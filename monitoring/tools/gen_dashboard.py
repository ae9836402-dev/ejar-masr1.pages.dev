#!/usr/bin/env python3
"""Generates grafana/dashboards/ejar-overview.json. Edit this file, run it, commit the JSON:  python3 monitoring/tools/gen_dashboard.py

The dashboard is provisioned read-only (see grafana/provisioning/dashboards/dashboards.yml), so the JSON in git is always what Grafana shows.
"""
import json, pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent / "grafana" / "dashboards" / "ejar-overview.json"
PROM = {"type": "prometheus", "uid": "prometheus"}
LOKI = {"type": "loki", "uid": "loki"}
_id = 0

def nid():
    global _id; _id += 1; return _id

def tgt(expr, legend=None, ref="A", ds=PROM, loki=False):
    t = {"datasource": ds, "expr": expr, "refId": ref}
    if legend is not None: t["legendFormat"] = legend
    if loki: t["queryType"] = "range"
    return t

def steps(*pairs):
    return {"mode": "absolute", "steps": [{"color": c, "value": v} for c, v in pairs]}

def row(title, y):
    return {"id": nid(), "type": "row", "title": title, "collapsed": False, "gridPos": {"h": 1, "w": 24, "x": 0, "y": y}, "panels": []}

def stat(title, targets, x, y, w, h=4, unit="none", thresholds=None, mappings=None, desc=""):
    d = {"unit": unit, "color": {"mode": "thresholds"}, "thresholds": thresholds or steps(("green", None))}
    if mappings: d["mappings"] = mappings
    return {"id": nid(), "type": "stat", "title": title, "description": desc, "datasource": targets[0]["datasource"], "gridPos": {"h": h, "w": w, "x": x, "y": y},
            "targets": targets, "fieldConfig": {"defaults": d, "overrides": []},
            "options": {"reduceOptions": {"calcs": ["lastNotNull"], "fields": "", "values": False}, "colorMode": "background", "graphMode": "none", "textMode": "auto", "orientation": "auto"}}

def series(title, targets, x, y, w, h=8, unit="none", desc="", stack=False):
    custom = {"lineWidth": 1, "fillOpacity": 12, "showPoints": "never", "spanNulls": True}
    if stack: custom["stacking"] = {"mode": "normal", "group": "A"}
    return {"id": nid(), "type": "timeseries", "title": title, "description": desc, "datasource": targets[0]["datasource"], "gridPos": {"h": h, "w": w, "x": x, "y": y},
            "targets": targets, "fieldConfig": {"defaults": {"unit": unit, "custom": custom}, "overrides": []},
            "options": {"legend": {"displayMode": "list", "placement": "bottom", "showLegend": True}, "tooltip": {"mode": "multi", "sort": "desc"}}}

def logs(title, expr, x, y, w, h=10, desc=""):
    return {"id": nid(), "type": "logs", "title": title, "description": desc, "datasource": LOKI, "gridPos": {"h": h, "w": w, "x": x, "y": y},
            "targets": [tgt(expr, ds=LOKI, loki=True)],
            "options": {"showTime": True, "wrapLogMessage": True, "sortOrder": "Descending", "enableLogDetails": True, "dedupStrategy": "none", "prettifyLogMessage": False}}

def text(title, md, x, y, w, h):
    return {"id": nid(), "type": "text", "title": title, "gridPos": {"h": h, "w": w, "x": x, "y": y}, "options": {"mode": "markdown", "content": md}}

UPDOWN = [{"type": "value", "options": {"0": {"text": "DOWN", "color": "red", "index": 0}, "1": {"text": "UP", "color": "green", "index": 1}}}]
REQ = 'ejar_http_requests_total'
FS = "stackdriver_firestore_instance_firestore_googleapis_com_document"

panels = []
y = 0
panels.append(row("Availability  |  الموقع شغال؟ (probes من بره)", y)); y += 1
panels += [
    stat("Site", [tgt('probe_success{job="blackbox_site"}')], 0, y, 5, mappings=UPDOWN, thresholds=steps(("red", None), ("green", 1)), desc="فحص HTTPS للصفحة الرئيسية كل 15 ثانية"),
    stat("API health", [tgt('probe_success{job="blackbox_api_health"}')], 5, y, 5, mappings=UPDOWN, thresholds=steps(("red", None), ("green", 1)), desc="/api/health: الـ service account شغال والـ project مطابق (كل 60 ثانية)"),
    stat("TLS certificate", [tgt('(probe_ssl_earliest_cert_expiry{job="blackbox_site"} - time()) / 86400')], 10, y, 5, unit="d", thresholds=steps(("red", None), ("orange", 3), ("green", 14)), desc="الأيام المتبقية على انتهاء الشهادة"),
    stat("5xx error rate (5m)", [tgt('(sum(rate(ejar_http_requests_total{status_class="5xx"}[5m])) or vector(0)) / clamp_min(sum(rate(ejar_http_requests_total[5m])), 0.0001)')], 15, y, 5, unit="percentunit", thresholds=steps(("green", None), ("orange", 0.01), ("red", 0.05)), desc="من لوج الـ Functions"),
    stat("Firing alerts", [tgt('count(ALERTS{alertstate="firing",alertname!="Watchdog"}) or vector(0)')], 20, y, 4, thresholds=steps(("green", None), ("red", 1)), desc="بدون Watchdog"),
]; y += 4
panels.append(series("Probe response time", [tgt('probe_duration_seconds{job=~"blackbox_site|blackbox_api_health"}', "{{job}}")], 0, y, 24, h=7, unit="s")); y += 7

panels.append(row("HTTP requests  |  طلبات الـ Functions (مشتقة من اللوج)", y)); y += 1
panels += [
    series("Requests/s by status class", [tgt(f'sum by (status_class) (rate({REQ}[5m]))', "{{status_class}}")], 0, y, 8, unit="reqps", stack=True),
    series("Requests/s by outcome", [tgt(f'sum by (outcome) (rate({REQ}[5m]))', "{{outcome}}")], 8, y, 8, unit="reqps", stack=True, desc="exceededCpu / exceededMemory معناها Cloudflare قطع الطلب لتخطي الحد"),
    series("Exceptions and console.error per minute", [tgt('sum(rate(ejar_function_exceptions_total[5m])) * 60', "unhandled exceptions", "A"), tgt('sum(rate(ejar_function_error_logs_total[5m])) * 60', "console.error", "B")], 16, y, 8, unit="none"),
]; y += 8

panels.append(row("Firestore  |  بديل DB connections (Firestore مفيهوش connections، الـ quota هو المهم)", y)); y += 1
panels += [
    stat("Reads (24h)", [tgt(f'sum(increase({FS}_read_count[24h]))')], 0, y, 4, h=8, thresholds=steps(("green", None), ("orange", 30000), ("red", 40000)), desc="الحد المجاني 50,000 في اليوم (Spark)"),
    stat("Writes (24h)", [tgt(f'sum(increase({FS}_write_count[24h]))')], 4, y, 4, h=8, thresholds=steps(("green", None), ("orange", 12000), ("red", 16000)), desc="الحد المجاني 20,000 في اليوم (Spark)"),
    series("Operations per 5 minutes", [tgt(f'sum(increase({FS}_read_count[5m]))', "reads", "A"), tgt(f'sum(increase({FS}_write_count[5m]))', "writes", "B"), tgt(f'sum(increase({FS}_delete_count[5m]))', "deletes", "C")], 8, y, 16, unit="none"),
]; y += 8

panels.append(row("Host  |  CPU / RAM / Disk لجهاز المراقبة", y)); y += 1
panels += [
    series("CPU usage", [tgt('100 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100', "cpu")], 0, y, 6, unit="percent"),
    series("RAM usage", [tgt('(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100', "ram")], 6, y, 6, unit="percent"),
    series("Disk used (/)", [tgt('(1 - node_filesystem_avail_bytes{mountpoint="/",fstype!="rootfs"} / node_filesystem_size_bytes{mountpoint="/",fstype!="rootfs"}) * 100', "disk")], 12, y, 6, unit="percent"),
    series("Load average", [tgt('node_load1', "1m", "A"), tgt('node_load5', "5m", "B"), tgt('node_load15', "15m", "C")], 18, y, 6),
]; y += 8

panels.append(row("Containers  |  ستاك المراقبة نفسه", y)); y += 1
panels += [
    series("CPU per container", [tgt('sum by (name) (rate(container_cpu_usage_seconds_total{name=~"ejar-mon-.+"}[5m])) * 100', "{{name}}")], 0, y, 12, unit="percent"),
    series("Memory per container", [tgt('container_memory_working_set_bytes{name=~"ejar-mon-.+"}', "{{name}}")], 12, y, 12, unit="bytes"),
]; y += 8

panels.append(row("Logs  |  لوج الـ Functions (بعد إخفاء الأسرار، محفوظ 7 أيام)", y)); y += 1
panels += [
    series("Log volume by status class", [tgt('sum by (status_class) (count_over_time({app="ejar"}[5m]))', "{{status_class}}", ds=LOKI, loki=True)], 0, y, 24, h=6, stack=True),
]; y += 6
panels += [
    logs("Errors and exceptions", '{app="ejar"} |~ "\\"has_(exception|error_log)\\":\\"yes\\""', 0, y, 12, desc="طلبات فيها exception أو console.error"),
    logs("Security events", '{app="ejar"} != "\\"security\\":\\"\\""', 12, y, 12, desc="auth-rejected / rate-limited / webhook-bad-signature / admin-denied ..."),
]; y += 10

panels.append(text("ما اللي اتغيّر عن الطلب الأصلي",
    "**JVM و MySQL connections مش موجودين في المشروع ده** (الموقع Cloudflare Pages + Functions + Firestore، مفيش سيرفر ولا JVM ولا MySQL).\n\n"
    "- بدل **JVM / CPU التطبيق**: `outcome=exceededCpu|exceededMemory` وأخطاء 5xx والـ exceptions من لوج الـ Functions.\n"
    "- بدل **DB connections**: قراءات/كتابات Firestore وحدّها اليومي.\n"
    "- **CPU / RAM** المعروضين هما لجهاز ستاك المراقبة نفسه (الموقع serverless).", 0, y, 24, 4))

dash = {
    "uid": "ejar-overview", "title": "Ejar - Overview", "tags": ["ejar"], "timezone": "browser", "schemaVersion": 39, "version": 1,
    "editable": False, "graphTooltip": 1, "refresh": "30s", "time": {"from": "now-6h", "to": "now"}, "templating": {"list": []},
    "annotations": {"list": []}, "links": [], "panels": panels,
}
OUT.write_text(json.dumps(dash, ensure_ascii=False, indent=1) + "\n", encoding="utf8")
print(f"wrote {OUT} ({len(panels)} panels)")
