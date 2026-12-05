"""Smoke-test a running Predictly API end to end (standard library only, so it runs anywhere).

    python -m scripts.smoke_test http://localhost:8000
    docker compose exec api python -m scripts.smoke_test

Registers a throwaway account, loads the synthetic demo dataset, waits for training, then checks
analytics, 7- and 30-day forecasts, nested ranges, explanations and sales drivers. Exit code 0 = pass.
The throwaway account stays in the database (its business only holds synthetic demo data).
"""

from __future__ import annotations

import json
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

TRAIN_TIMEOUT_S = 900


class Api:
    def __init__(self, base: str):
        self.base = base.rstrip("/")
        self.token: str | None = None

    def call(self, method: str, path: str, body: dict | None = None, form: dict | None = None) -> tuple[int, dict]:
        headers = {"Accept": "application/json"}
        data = None
        if body is not None:
            data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
        elif form is not None:
            data, headers["Content-Type"] = urllib.parse.urlencode(form).encode(), "application/x-www-form-urlencoded"
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")


def check(ok: bool, label: str, detail: object = "") -> None:
    print(f"  {'PASS' if ok else 'FAIL'}  {label}" + (f"  ({detail})" if detail != "" else ""), flush=True)
    if not ok:
        sys.exit(1)


def main(base: str) -> None:
    api = Api(base)
    print(f"Smoke test against {api.base}")

    s, h = api.call("GET", "/health")
    check(s == 200 and h.get("status") == "ok", "health", h.get("version"))

    email, password = f"smoke-{secrets.token_hex(4)}@example.com", secrets.token_urlsafe(12)
    s, r = api.call("POST", "/auth/register", {"email": email, "password": password, "business_name": "Smoke Test Cafe"})
    check(s == 201, "register", email)
    s, r = api.call("POST", "/auth/login", form={"username": email, "password": password})
    check(s == 200 and "access_token" in r, "login")
    api.token = r["access_token"]

    s, r = api.call("POST", "/datasets/demo")
    check(s == 200 and r.get("imported"), "load synthetic demo data", f"{r.get('dataset', {}).get('rows')} rows")

    s, o = api.call("GET", "/analytics/overview?days=30")
    check(s == 200 and o["kpis"]["revenue"] > 0, "dashboard analytics", f"RM {o['kpis']['revenue']:,.0f} in 30 days")

    start = time.time()
    while True:
        s, st = api.call("GET", "/models/status")
        if st.get("status") in ("ready", "failed") or time.time() - start > TRAIN_TIMEOUT_S:
            break
        time.sleep(5)
    check(st.get("status") == "ready", "model training", f"{st.get('model_name')} in {time.time() - start:.0f}s"
          if st.get("status") == "ready" else st.get("error") or "timed out")

    for horizon in (7, 30):
        s, f = api.call("GET", f"/forecasts?horizon={horizon}")
        ok = s == 200 and len(f["forecast"]) == horizon and all(
            p["lower"] <= p.get("lower_50", p["lower"]) <= p["yhat"] <= p.get("upper_50", p["upper"]) <= p["upper"]
            for p in f["forecast"])
        check(ok, f"{horizon}-day forecast with ranges", f"total RM {f.get('total_yhat', 0):,.0f}" if s == 200 else f)

    s, x = api.call("GET", "/forecasts/explanation?horizon=7")
    check(s == 200 and len(x["days"]) == 7, "forecast explanation", x.get("method"))
    s, d = api.call("GET", "/models/drivers")
    check(s == 200 and len(d["weekday_effects"]) == 7, "sales drivers", d.get("model"))
    s, e = api.call("GET", "/models/evaluation")
    check(s == 200 and e["selected"] in e["candidates"], "model evaluation", f"selected {e.get('selected')}")
    print("All checks passed.")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000")
