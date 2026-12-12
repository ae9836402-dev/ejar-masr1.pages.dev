#!/usr/bin/env python3
"""Tests the masking rules that REALLY run: it reads every `stage.replace` block from alloy/config.alloy and applies them, in order, to realistic log lines.

Alloy replaces only the capture group of each match (documented), and uses RE2. Python's `re` is a superset of RE2, so this file also rejects any
construct RE2 does not have (look-around, back-references, huge repeats), so a rule cannot pass here and fail inside Alloy.
Run: python3 monitoring/tests/test_masking.py
"""
import json, pathlib, re, sys

CONFIG = pathlib.Path(__file__).resolve().parent.parent / "alloy" / "config.alloy"

def load_rules():
    text = CONFIG.read_text(encoding="utf8")
    rules = []
    for block in re.finditer(r"stage\.replace\s*\{(.*?)\n\s*\}", text, re.S):
        body = block.group(1)
        expr = re.search(r"expression\s*=\s*`([^`]*)`", body)
        repl = re.search(r'replace\s*=\s*"([^"]*)"', body)
        assert expr and repl, f"unparsable stage.replace block: {body!r}"
        rules.append((expr.group(1), repl.group(1)))
    return rules

def check_re2_compatible(pattern):
    for bad in (r"(?=", r"(?!", r"(?<=", r"(?<!", r"(?>", r"(?P=", ):
        assert bad not in pattern, f"not RE2: {bad} in {pattern}"
    assert not re.search(r"\\[1-9]", pattern), f"back-reference is not RE2: {pattern}"
    for n in re.findall(r"\{(\d+)(?:,(\d*))?\}", pattern):
        assert max(int(n[0]), int(n[1] or 0)) <= 1000, f"RE2 repeat limit is 1000: {pattern}"
    assert re.compile(pattern).groups == 1, f"each rule must have exactly one capture group: {pattern}"

def apply(rules, line):
    for expr, repl in rules:
        rx = re.compile(expr)
        out, last = [], 0
        for m in rx.finditer(line):                       # every match, only the capture group is replaced
            out.append(line[last:m.start(1)]); out.append(repl); last = m.end(1)
        out.append(line[last:]); line = "".join(out)
    return line

def request(messages, **over):
    ev = {"outcome": "ok", "status_class": "2xx", "has_exception": "no", "has_error_log": "no", "security": "", "ts": 1765500000000,
          "method": "POST", "path": "/api/x", "status": 200, "exceptions": [],
          "logs": [{"level": "log", "message": messages}]}
    ev.update(over)
    return json.dumps(ev, separators=(",", ":"), ensure_ascii=False)

JWT = "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwiZW1haWwiOiJ4QHkuY29tIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1rwW1gFWFOEjXk"
PEM = "-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\\nabcDEF1234+/=\\n-----END PRIVATE KEY-----\\n"

# (name, log message list, secret fragments that MUST disappear)
MUST_MASK = [
    ("json password",        ['{"user":"a","password":"hunter2-Secret!"}'],                                   ["hunter2-Secret"]),
    ("json stringified once", [json.dumps({"password": "S3cr3tPassw0rd"})],                                   ["S3cr3tPassw0rd"]),
    ("json stringified twice", [json.dumps(json.dumps({"password": "Tw1ceEscap3d!"}))[1:-1]],                ["Tw1ceEscap3d"]),
    ("passwd= form",         ["login failed passwd=abc12345&next=/"],                                         ["abc12345"]),
    ("bearer header",        ["fetch failed, headers: Authorization: Bearer abcDEF123456tokenvalue"],         ["abcDEF123456tokenvalue"]),
    ("authorization json",   ['{"authorization":"Bearer abcDEF123456tokenvalue"}'],                           ["abcDEF123456tokenvalue"]),
    ("basic auth",           ["Authorization: Basic dXNlcjpwYXNzd29yZDEyMw=="],                               ["dXNlcjpwYXNzd29yZDEyMw"]),
    ("jwt",                  [f"verify failed for {JWT}"],                                                    ["dBjftJeZ4CVPmB92K27uhbUJU1p1rwW1gFWFOEjXk", "eyJzdWIiOiIxMjM0NTY3ODkwIiwi"]),
    ("id_token json",        [f'{{"id_token":"{JWT}"}}'],                                                     ["dBjftJeZ4CVPmB92K27uhbUJU1p1rwW1gFWFOEjXk"]),
    ("google api key",       ["gemini call failed AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q"],                 ["AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q"]),
    ("sk- key",              ["using sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789"],                     ["abcdefghijklmnopqrstuvwxyz0123456789"]),
    ("resend key",           ["resend rejected re_AbCdEfGh12345678_xyzXYZ0123"],                              ["AbCdEfGh12345678"]),
    ("paymob key",           ["paymob secret egy_sk_live_0123456789abcdef"],                                  ["0123456789abcdef"]),
    ("url token",            ["GET https://x.test/cb?foo=1&token=Zm9vYmFyYmF6&bar=2"],                        ["Zm9vYmFyYmF6"]),
    ("url hmac",             ["callback https://x.test/api/pay-webhook?hmac=0a1b2c3d4e5f6a7b8c9d"],           ["0a1b2c3d4e5f6a7b8c9d"]),
    ("api_key= logfmt",      ["request api_key=ABCDEFGH12345678 status=500"],                                 ["ABCDEFGH12345678"]),
    ("cookie",               ['{"cookie":"session=topsecretvalue123"}'],                                      ["topsecretvalue123"]),
    ("private key block",    [f'{{"private_key":"{PEM}"}}'],                                                  ["MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw", "abcDEF1234"]),
    ("client_secret",        ["oauth error client_secret: GOCSPX-abcdefghijklmnop"],                          ["GOCSPX-abcdefghijklmnop"]),
    ("refresh_token",        ['{"refresh_token":"1//0gAbCdEfGhIjKlMnOp"}'],                                   ["1//0gAbCdEfGhIjKlMnOp"]),
]

# Lines that must pass through UNCHANGED (masking too much would blind the alerts and the dashboards).
MUST_KEEP = [
    ("security event",  request([json.dumps({"security": "webhook-bad-signature", "ip": "203.0.113.9", "path": "/api/pay-webhook"})], security="webhook-bad-signature")),
    ("auth rejected",   request([json.dumps({"security": "auth-rejected", "ip": "203.0.113.9", "path": "/api/reveal"})], security="auth-rejected")),
    ("plain error",     request(["TypeError: Cannot read properties of undefined (reading 'uid')"], has_error_log="yes")),
    ("arabic message",  request(["حصل خطأ في الاتصال بـ Firestore"])),
    ("status fields",   request([], status=503, status_class="5xx", outcome="exceptionThrown")),
    ("words, not keys", request(["the passed value was fine, bypass ok, tokenizer ready, skeleton-key-lookup-service-name"])),
]

def main():
    rules = load_rules()
    assert len(rules) >= 7, f"expected the full set of masking rules, found {len(rules)}"
    for expr, _ in rules: check_re2_compatible(expr)
    failures = []
    for name, messages, secrets in MUST_MASK:
        line = request(messages)
        json.loads(line)
        out = apply(rules, line)
        leaked = [s for s in secrets if s in out]
        if leaked: failures.append(f"LEAK   {name}: {leaked}\n        -> {out}")
        try: json.loads(out)
        except ValueError as e: failures.append(f"BROKE  {name}: masking produced invalid JSON ({e})\n        -> {out}")
        if "MASKED" not in out: failures.append(f"NOOP   {name}: nothing was replaced")
    for name, line in MUST_KEEP:
        out = apply(rules, line)
        if out != line: failures.append(f"OVER-MASKED {name}:\n        before {line}\n        after  {out}")
    # Idempotent: running the pipeline twice must not change anything further.
    for name, messages, _ in MUST_MASK:
        once = apply(rules, request(messages))
        if apply(rules, once) != once: failures.append(f"NOT IDEMPOTENT {name}")
    for f in failures: print(f)
    print(f"{len(rules)} masking rules | {len(MUST_MASK)} secret cases | {len(MUST_KEEP)} must-keep lines | {'FAILED: ' + str(len(failures)) if failures else 'ALL PASSED'}")
    return 1 if failures else 0

if __name__ == "__main__":
    sys.exit(main())
