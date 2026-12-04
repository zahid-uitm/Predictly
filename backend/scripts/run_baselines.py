"""Rolling-origin validation of baseline forecasters on the SYNTHETIC demo data.

The final test window is NOT touched here (reserved for the selected model in Step 3).

Usage (from backend/):
    .venv\\Scripts\\python -m scripts.run_baselines
"""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from app.data.demo import load_demo
from app.ml.backtest import EvaluationPlan, rolling_origin
from app.ml.baselines import BASELINES
from app.ml.metrics import all_metrics

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "reports" / "baselines.md"
JSON_OUT = ROOT / "artifacts" / "baselines_validation.json"
HORIZONS = [7, 30]


def _fmt(m: dict) -> str:
    w = "n/a" if m["wape"] is None else f"{m['wape']:.1%}"
    return f"{m['mae']:,.1f} | {m['rmse']:,.1f} | {w} | {m['bias']:+,.1f}"


def main() -> None:
    demo = load_demo()
    plan = EvaluationPlan()
    y = demo.y_sales
    periods = plan.periods(y.index)
    results: dict = {"plan": plan.__dict__, "periods": {k: str(v.date()) for k, v in periods.items()},
                     "business": {}, "products": {}}

    lines = ["# Baseline validation results", "",
             "> SYNTHETIC DATA — demonstrates the evaluation pipeline only.", "",
             "| Period | Start | End |", "|---|---|---|",
             f"| Train | {periods['train_start'].date()} | {periods['train_end'].date()} |",
             f"| Validation (rolling origins, step {plan.step_days}d) | {periods['val_start'].date()} | {periods['val_end'].date()} |",
             f"| Test (untouched) | {periods['test_start'].date()} | {periods['test_end'].date()} |", ""]

    # ---- business-level daily net sales
    lines += ["## Business-level daily net sales (RM)", ""]
    for h in HORIZONS:
        origins = plan.origins(y.index, h, "val")
        lines += [f"### Horizon {h} days ({len(origins)} origins)", "",
                  "| Model | MAE | RMSE | WAPE | Bias |", "|---|---|---|---|---|"]
        results["business"][h] = {}
        for name, factory in BASELINES.items():
            r = rolling_origin(y, factory, h, origins)
            s = r.summary()
            results["business"][h][name] = s
            lines.append(f"| {name} | {_fmt(s['overall'])} |")
            print(f"[business h={h:>2}] {name:<20} {_fmt(s['overall'])}")
        best = min(results["business"][h], key=lambda k: results["business"][h][k]["overall"]["mae"])
        lines += ["", f"Best baseline by MAE: **{best}**", ""]

    # ---- product-level daily quantity (pooled metrics across products)
    lines += ["## Product-level daily quantity (pooled over all products)", ""]
    pids = sorted(demo.products["product_id"].unique())
    for h in HORIZONS:
        origins = plan.origins(y.index, h, "val")
        lines += [f"### Horizon {h} days", "", "| Model | MAE | RMSE | WAPE | Bias |", "|---|---|---|---|---|"]
        results["products"][h] = {}
        for name, factory in BASELINES.items():
            frames = []
            for pid in pids:
                frames.append(rolling_origin(demo.product_series(pid), factory, h, origins).predictions.assign(product_id=pid))
            allp = pd.concat(frames)
            m = all_metrics(allp["y_true"], allp["y_pred"])
            per_prod = {pid: all_metrics(g["y_true"], g["y_pred"]) for pid, g in allp.groupby("product_id")}
            results["products"][h][name] = {"pooled": m, "per_product": per_prod}
            lines.append(f"| {name} | {_fmt(m)} |")
            print(f"[products h={h:>2}] {name:<20} {_fmt(m)}")
        lines.append("")

    lines += ["## Notes", "",
              "- MAE/RMSE are in RM (business) or units (products); WAPE = Σ|error| / Σ|actual|.",
              "- Bias > 0 means over-forecasting. Closed days are excluded from scoring.",
              "- Any Step 3 model must be compared against the best baseline on the same origins.", ""]

    REPORT.parent.mkdir(parents=True, exist_ok=True)
    JSON_OUT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text("\n".join(lines), encoding="utf-8")
    JSON_OUT.write_text(json.dumps(results, indent=2, default=str), encoding="utf-8")
    print(f"Report: {REPORT}\nJSON:   {JSON_OUT}")


if __name__ == "__main__":
    main()
