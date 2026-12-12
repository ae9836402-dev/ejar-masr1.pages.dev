#!/usr/bin/env python3
"""Offline checks of the whole monitoring stack: security posture, internal consistency, and the stated requirements.
No Docker needed. It cannot replace promtool/amtool (./check.sh runs those), but it catches the mistakes that hurt most:
an exposed port, a secret in an environment variable, a typo in an inhibition rule, a metric nobody produces.
Run: python3 monitoring/tests/test_static.py
"""
import json, pathlib, re, sys
import yaml

ROOT = pathlib.Path(__file__).resolve().parent.parent
failures, checks = [], 0

def check(cond, msg):
    global checks
    checks += 1
    if not cond: failures.append(msg)

def load(rel): return yaml.safe_load((ROOT / rel).read_text(encoding="utf8"))

def render(rel, values):
    t = (ROOT / rel).read_text(encoding="utf8")
    for k, v in values.items(): t = t.replace(f"@@{k}@@", v)
    check(not re.search(r"@@[A-Z_]+@@", t), f"{rel}: unreplaced placeholder after rendering")
    return yaml.safe_load(t)

SAMPLE = {"SITE_URL": "https://site.example.test", "SMTP_HOST": "smtp.example.test", "SMTP_PORT": "587", "SMTP_USER": "u",
          "ALERT_EMAIL_FROM": "alerts@example.test", "ALERT_EMAIL_TO": "owner@example.test"}

# ------------------------------------------------------------------ docker-compose.yml: "never expose monitoring endpoints publicly"
compose = load("docker-compose.yml")
services = compose["services"]
EDGE_ALLOWED = {"alertmanager", "blackbox", "stackdriver-exporter", "log-tail", "grafana"}   # the only services that must reach the internet

for name, s in services.items():
    ports = s.get("ports", [])
    if name == "grafana":
        check(len(ports) == 1 and str(ports[0]).startswith("127.0.0.1:"), "grafana must publish exactly one port, bound to 127.0.0.1")
    else:
        check(not ports, f"{name}: must not publish any port (found {ports})")
    check(not s.get("privileged"), f"{name}: privileged")
    check(s.get("network_mode") != "host", f"{name}: network_mode host")
    check(s.get("pid") != "host", f"{name}: pid host")
    check(not s.get("cap_add"), f"{name}: adds capabilities")
    check(s.get("cap_drop") == ["ALL"], f"{name}: must drop ALL capabilities")
    check("no-new-privileges:true" in (s.get("security_opt") or []), f"{name}: missing no-new-privileges")
    check(s.get("read_only") is True, f"{name}: root filesystem must be read-only")
    check("mem_limit" in s, f"{name}: no memory limit")
    check(s.get("restart") == "unless-stopped", f"{name}: no restart policy")
    nets = set(s.get("networks") or [])
    check(nets <= {"backend", "edge"} and nets, f"{name}: must be on backend and/or edge only (got {nets})")
    check(("edge" in nets) == (name in EDGE_ALLOWED), f"{name}: edge (internet) access should be {name in EDGE_ALLOWED}, is {'edge' in nets}")
    img = s.get("image", "")
    if "build" not in s: check(":" in img and not img.endswith(":latest"), f"{name}: image must be pinned to a version ({img})")
    for v in s.get("volumes", []):
        if isinstance(v, str) and (v.startswith("/") or v.startswith("./")):
            check(re.search(r":(ro|[a-z,]*ro[a-z,]*)$", v) is not None, f"{name}: host path mounted read-write: {v}")
            check("docker.sock" not in v, f"{name}: mounts the Docker socket: {v}")
    for k, v in (s.get("environment") or {}).items():
        if re.search(r"PASS(WORD)?|SECRET|TOKEN|API_?KEY|PRIVATE", k, re.I):
            check(k.endswith("__FILE") or str(v).startswith("/run/secrets/"), f"{name}: secret-looking variable {k} must come from a file")
        check(not re.search(r"-----BEGIN|AIza[0-9A-Za-z_-]{20}|eyJ[A-Za-z0-9_-]{20}", str(v)), f"{name}: literal secret in environment {k}")

check(compose["networks"]["backend"].get("internal") is True, "backend network must be internal (no internet)")
secret_names = set(compose["secrets"])
for name, s in services.items():
    for sec in s.get("secrets", []): check(sec in secret_names, f"{name}: unknown secret {sec}")
for sec, d in compose["secrets"].items(): check(str(d["file"]).startswith("./secrets/"), f"secret {sec} must live under ./secrets")
check(set(compose["secrets"]) == {"grafana_admin_password", "smtp_password", "cloudflare_api_token", "gcp_monitoring_sa"}, "unexpected set of secrets")
for name in services: check(services[name].get("container_name") == f"ejar-mon-{ {'stackdriver-exporter': 'stackdriver'}.get(name, name) }", f"{name}: container_name must be ejar-mon-<name> (alert rules rely on it)")

# ------------------------------------------------------------------ Prometheus
prom = render("prometheus/prometheus.yml.tmpl", SAMPLE)
check(prom["global"]["scrape_interval"] == "15s", "global scrape_interval must be 15s")
known_hosts = set(services) | {"localhost"}
probe_jobs = {}
for job in prom["scrape_configs"]:
    for sc in job["static_configs"]:
        for t in sc["targets"]:
            if job.get("metrics_path") == "/probe": probe_jobs[job["job_name"]] = (t, job["params"]["module"][0])
            else: check(t.split(":")[0] in known_hosts, f"job {job['job_name']}: target {t} is not a compose service")
        if job["job_name"] not in probe_jobs and job.get("metrics_path") != "/probe": check("service" in sc.get("labels", {}), f"job {job['job_name']}: missing service label")
    if job["job_name"] != "stackdriver" and not job["job_name"].endswith("api_health"):
        check("scrape_interval" not in job, f"job {job['job_name']}: only stackdriver and api_health may override the 15s interval")
check(prom["scrape_configs"][-1]["scrape_interval"] == "60s", "api_health probe must be 60s (the endpoint is rate limited to 30 calls / 10 min / IP)")
check(any(j["job_name"] == "stackdriver" and j["scrape_interval"] == "2m" for j in prom["scrape_configs"]), "stackdriver must be scraped every 2m (the exporter calls Google on every scrape)")
blackbox = load("blackbox/blackbox.yml")["modules"]
for job, (target, module) in probe_jobs.items():
    check(module in blackbox, f"probe job {job}: module {module} is not defined in blackbox.yml")
    check(target.startswith("https://"), f"probe job {job}: target must be https")
check("api_health" in "".join(probe_jobs) and "regexp" in json.dumps(blackbox["http_api_health"]["http"]), "the API health probe must verify the response body, not only the status code")

# ------------------------------------------------------------------ alert rules (Prometheus + Loki)
def groups_of(rel):
    return load(rel)["groups"]

all_rules = []
for rel in ["prometheus/rules/app.rules.yml", "prometheus/rules/infra.rules.yml", "prometheus/rules/firestore.rules.yml", "loki/rules/alerts.yml"]:
    for g in groups_of(rel):
        for r in g["rules"]:
            all_rules.append((rel, r))
            check("alert" in r and "expr" in r, f"{rel}: rule without alert/expr: {r}")
            n = r.get("alert", "?")
            check(r["labels"].get("severity") in {"critical", "warning", "none"}, f"{rel}: {n}: severity must be critical|warning")
            check("service" in r["labels"], f"{rel}: {n}: missing service label (routing and inhibition use it)")
            check("summary" in r.get("annotations", {}) and "description" in r["annotations"], f"{rel}: {n}: needs summary and description")
            e = r["expr"]
            for o, c in ("()", "[]", "{}"): check(e.count(o) == e.count(c), f"{rel}: {n}: unbalanced {o}{c} in expr")
            check(e.count('"') % 2 == 0, f"{rel}: {n}: odd number of quotes in expr")
alert_names = [r["alert"] for _, r in all_rules]
check(len(alert_names) == len(set(alert_names)), f"duplicate alert names: {[a for a in alert_names if alert_names.count(a) > 1]}")
for needed in ["SiteDown", "ApiHealthDown", "TLSCertExpiringSoon", "HttpErrorRateHigh", "HostHighCpu", "HostHighMemory", "HostDiskLow", "TargetDown", "Watchdog", "PaymentWebhookSignatureRejected", "FirestoreReadsNearQuota"]:
    check(needed in alert_names, f"missing the expected alert {needed}")
for sev_pair in (("HttpErrorRateCritical", "HttpErrorRateHigh"), ("TLSCertExpiryCritical", "TLSCertExpiringSoon"), ("HostDiskCritical", "HostDiskLow"), ("PaymentWebhookSignatureBurst", "PaymentWebhookSignatureRejected")):
    for n in sev_pair: check(n in alert_names, f"inhibition pair refers to missing alert {n}")

# ------------------------------------------------------------------ metrics produced by Alloy are the ones the rules and the dashboard use
alloy = (ROOT / "alloy/config.alloy").read_text(encoding="utf8")
# each counter block has `name` then `prefix`; the metric Prometheus sees is prefix + name
produced = {m.group(2) + m.group(1) for m in re.finditer(r'metric\.counter\s*\{[^}]*?name\s*=\s*"([a-z_]+)"[^}]*?prefix\s*=\s*"([a-z_]+)"', alloy, re.S)}
check(produced == {"ejar_http_requests_total", "ejar_function_exceptions_total", "ejar_function_error_logs_total"}, f"Alloy produces unexpected metrics: {produced}")
dash = json.loads((ROOT / "grafana/dashboards/ejar-overview.json").read_text(encoding="utf8"))
used = set()
for _, r in all_rules: used |= set(re.findall(r"\bejar_[a-z_]+", r["expr"]))
for p in dash["panels"]:
    for t in p.get("targets", []): used |= set(re.findall(r"\bejar_[a-z_]+", t["expr"]))
check(used <= produced, f"rules/dashboard use metrics that Alloy never produces: {sorted(used - produced)}")
check({"status_class", "outcome"} <= set(re.findall(r'^\s{6}(\w+)\s*= ""', alloy.split("stage.labels", 1)[1].split("}", 1)[0], re.M)), "Alloy must promote status_class and outcome to labels (rules and dashboard filter on them)")

# ------------------------------------------------------------------ Alertmanager
am = render("alertmanager/alertmanager.yml.tmpl", SAMPLE)
check("smtp_auth_password" not in am["global"] and am["global"].get("smtp_auth_password_file") == "/run/secrets/smtp_password", "SMTP password must come from the secret file")
check(am["global"].get("smtp_require_tls") is True, "SMTP must require TLS")
for rcv in am["receivers"]:
    for ec in rcv.get("email_configs", []): check(ec.get("send_resolved") is True, f"receiver {rcv['name']}: send_resolved must be true (resolved alerts requirement)")
check(any(r["name"] == "email" for r in am["receivers"]) and any(r["name"] == "email-critical" for r in am["receivers"]), "email receivers missing")
check(any(r.get("receiver") == "null" and "Watchdog" in json.dumps(r) for r in am["route"]["routes"]), "Watchdog must be routed to the empty receiver")
check(any("critical" in json.dumps(r) and r["receiver"] == "email-critical" for r in am["route"]["routes"]), "critical alerts need their own route")
inhibit = am["inhibit_rules"]
check(len(inhibit) >= 3, "inhibition rules are required")
def names_in(matchers):
    out = []
    for m in matchers:
        mm = re.match(r'alertname\s*(=~|=)\s*"(.*)"$', m)
        if mm: out.append((mm.group(1), mm.group(2)))
    return out
for i, rule in enumerate(inhibit):
    for side in ("source_matchers", "target_matchers"):
        for op, val in names_in(rule[side]):
            parts = val.split("|") if op == "=~" else [val]
            for part in parts:
                hit = [a for a in alert_names if re.fullmatch(part, a)]
                check(hit, f"inhibit rule #{i} {side}: '{part}' matches no alert (typo? it would silently never inhibit)")
    check(rule.get("equal"), f"inhibit rule #{i}: needs `equal` labels, otherwise it would mute unrelated alerts")

# ------------------------------------------------------------------ Loki: 7 day retention
loki = load("loki/loki-config.yml")
check(loki["limits_config"]["retention_period"] == "168h", "Loki retention must be 168h (7 days)")
check(loki["compactor"]["retention_enabled"] is True, "compactor.retention_enabled must be true or the retention is not applied")
check(loki["compactor"].get("delete_request_store") == "filesystem", "Loki 3.x needs compactor.delete_request_store")
check(loki["limits_config"]["reject_old_samples_max_age"] == "168h", "must not accept samples older than the retention")
check(loki["auth_enabled"] is False and "loki" in services and not services["loki"].get("ports"), "Loki has no auth: it must never publish a port")
check(str(loki["ruler"]["alertmanager_url"]).startswith("http://alertmanager:"), "Loki ruler must talk to the internal Alertmanager")

# ------------------------------------------------------------------ Grafana
ds = load("grafana/provisioning/datasources/datasources.yml")["datasources"]
check({d["uid"] for d in ds} == {"prometheus", "loki", "alertmanager"}, "datasource uids changed: the dashboard refers to prometheus and loki")
ids = [p["id"] for p in dash["panels"]]
check(len(ids) == len(set(ids)), "duplicate panel ids in the dashboard")
check({"prometheus", "loki"} >= {(t["datasource"]["uid"]) for p in dash["panels"] for t in p.get("targets", [])}, "dashboard uses an unknown datasource")
env = services["grafana"]["environment"]
check(env["GF_AUTH_ANONYMOUS_ENABLED"] == "false" and env["GF_USERS_ALLOW_SIGN_UP"] == "false", "Grafana must not allow anonymous access or sign-up")

print(f"{checks} checks | {'FAILED: ' + str(len(failures)) if failures else 'ALL PASSED'}")
for f in failures: print("  ✗", f)
sys.exit(1 if failures else 0)
