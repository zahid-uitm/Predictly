"""Train, compare and select a forecasting model on the SYNTHETIC demo data.

Pipeline (Predictly.md §11-12):
  1. Rolling-origin VALIDATION backtest of every candidate (30-day forecasts,
     weekly origins). 7-day metrics = lead times 1-7 of the same forecasts.
  2. Feature ablation A-D with the same model family (XGBoost) and origins.
  3. Select the best *deployable* candidate by validation WAPE (lead 1-30).
     Feature sets using weather (C, D) are research-only: the backtest uses
     observed weather in place of a weather forecast (optimistic).
  4. Calibrate empirical prediction intervals on the validation residuals.
  5. Evaluate ONCE on the untouched TEST window (selection already fixed).
  6. Refit the selected model on all data and save a versioned artifact.

Usage (from backend/):
    .venv\\Scripts\\python -m scripts.train
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import pandas as pd  # noqa: E402

from app.data.demo import load_demo  # noqa: E402
from app.ml.backtest import BacktestResult, EvaluationPlan, rolling_origin  # noqa: E402
from app.ml.baselines import MovingAverage, SeasonalMovingAverage, SeasonalNaive  # noqa: E402
from app.ml.features import FEATURE_SETS, build_exog  # noqa: E402
from app.ml.intervals import EmpiricalIntervals  # noqa: E402
from app.ml.metrics import all_metrics, interval_coverage  # noqa: E402
from app.ml.models import DEFAULT_XGB_PARAMS, SarimaForecaster, XGBoostForecaster  # noqa: E402
from app.ml.registry import save_model  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
REPORT_DIR = ROOT / "reports"
FIG_DIR = REPORT_DIR / "model_selection"
EVAL_JSON = ROOT / "artifacts" / "evaluation.json"
H = 30
COVERAGE = 0.8
SARIMAX_EXOG = ["is_public_holiday", "is_ramadan", "is_festive_period", "is_payday_window"]
BRAND = "#0F766E"

# name -> (factory, family, deployable, note)
CANDIDATES: dict[str, tuple] = {
    "seasonal_naive_7": (lambda: SeasonalNaive(7), "baseline", True, ""),
    "moving_average_28": (lambda: MovingAverage(28), "baseline", True, ""),
    "weekday_average_4w": (lambda: SeasonalMovingAverage(4), "baseline", True, ""),
    "sarima": (lambda: SarimaForecaster(), "sarima", True, ""),
    "sarimax": (lambda: SarimaForecaster(exog_cols=SARIMAX_EXOG), "sarima", True, "MY calendar regressors"),
    "xgboost_A": (lambda: XGBoostForecaster("A"), "xgboost", True, "sales + basic calendar"),
    "xgboost_B": (lambda: XGBoostForecaster("B"), "xgboost", True, "A + Malaysian holidays/festivals"),
    "xgboost_C": (lambda: XGBoostForecaster("C"), "xgboost", False, "B + weather (observed weather = oracle)"),
    "xgboost_D": (lambda: XGBoostForecaster("D"), "xgboost", False, "C + promotions (needs weather forecast)"),
}


def lead_metrics(r: BacktestResult, max_h: int) -> dict:
    p = r.predictions[r.predictions["h"] <= max_h]
    return all_metrics(p["y_true"], p["y_pred"])


def pct(x) -> str:
    return "n/a" if x is None else f"{x:.2%}"


def win_rate(a: BacktestResult, b: BacktestResult, max_h: int) -> float:
    """Share of origins where model a has lower MAE than model b (lead 1..max_h)."""
    def per_origin(r):
        p = r.predictions[r.predictions["h"] <= max_h].assign(ae=lambda d: (d.y_true - d.y_pred).abs())
        return p.groupby("origin")["ae"].mean()
    ea, eb = per_origin(a), per_origin(b)
    return float((ea < eb).mean())


def main() -> None:
    t0 = time.time()
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    demo = load_demo()
    y = demo.y_sales
    exog = build_exog(y.index, weather=demo.weather, promo=demo.promo_share)
    plan = EvaluationPlan()
    periods = plan.periods(y.index)
    val_origins = plan.origins(y.index, H, "val")
    test_origins = plan.origins(y.index, H, "test")
    print(f"Validation origins: {len(val_origins)}, test origins: {len(test_origins)}")

    # ---------------- 1. validation backtests
    val: dict[str, BacktestResult] = {}
    for name, (factory, *_rest) in CANDIDATES.items():
        t = time.time()
        val[name] = rolling_origin(y, factory, H, val_origins, exog=exog, period="val")
        m30 = lead_metrics(val[name], 30)
        print(f"[val] {name:<20} WAPE(1-30)={pct(m30['wape'])}  ({time.time() - t:.1f}s)")

    val_tbl = {n: {"h1_7": lead_metrics(r, 7), "h1_30": lead_metrics(r, 30)} for n, r in val.items()}

    # ---------------- 2. selection
    baselines = [n for n, c in CANDIDATES.items() if c[1] == "baseline"]
    best_baseline = min(baselines, key=lambda n: val_tbl[n]["h1_30"]["wape"])
    deployable = [n for n, c in CANDIDATES.items() if c[2]]
    selected = min(deployable, key=lambda n: val_tbl[n]["h1_30"]["wape"])
    print(f"Selected: {selected} (best baseline: {best_baseline})")

    # ---------------- 3. intervals (calibrated on validation)
    intervals = EmpiricalIntervals(coverage=COVERAGE).fit(val[selected].predictions)

    # ---------------- 4. single test evaluation
    test: dict[str, BacktestResult] = {}
    for name in CANDIDATES:
        test[name] = rolling_origin(y, CANDIDATES[name][0], H, test_origins, exog=exog, period="test")
    test_tbl = {n: {"h1_7": lead_metrics(r, 7), "h1_30": lead_metrics(r, 30)} for n, r in test.items()}
    tp = test[selected].predictions.copy()
    tp[["lower", "upper"]] = intervals.apply(tp["y_pred"], tp["h"]).to_numpy()
    cov = {
        "h1_7": interval_coverage(*[tp.loc[tp.h <= 7, c] for c in ("y_true", "lower", "upper")]),
        "h1_30": interval_coverage(tp["y_true"], tp["lower"], tp["upper"]),
    }
    vp = val[selected].predictions.copy()
    vp[["lower", "upper"]] = intervals.apply(vp["y_pred"], vp["h"]).to_numpy()
    cov_val = interval_coverage(vp["y_true"], vp["lower"], vp["upper"])

    # ---------------- 5. charts
    fig, ax = plt.subplots(figsize=(10, 3.8))
    for name, color in [(best_baseline, "#94A3B8"), ("sarimax", "#F59E0B"), (selected, BRAND)]:
        p = val[name].predictions.assign(ape=lambda d: (d.y_true - d.y_pred).abs())
        g = p.groupby("h").apply(lambda d: d["ape"].sum() / d["y_true"].abs().sum(), include_groups=False)
        ax.plot(g.index, g * 100, marker="o", ms=3, label=name, color=color)
    ax.set_xlabel("Lead time (days ahead)"); ax.set_ylabel("WAPE (%)")
    ax.set_title("Validation WAPE by lead time"); ax.legend()
    fig.tight_layout(); fig.savefig(FIG_DIR / "wape_by_lead.png"); plt.close(fig)

    fig, ax = plt.subplots(figsize=(8, 3.4))
    abl = [f"xgboost_{k}" for k in FEATURE_SETS]
    vals7 = [val_tbl[n]["h1_7"]["wape"] * 100 for n in abl]
    vals30 = [val_tbl[n]["h1_30"]["wape"] * 100 for n in abl]
    xs = range(len(abl))
    ax.bar([x - 0.2 for x in xs], vals7, 0.4, label="lead 1-7", color="#5EEAD4")
    ax.bar([x + 0.2 for x in xs], vals30, 0.4, label="lead 1-30", color=BRAND)
    ax.axhline(val_tbl[best_baseline]["h1_30"]["wape"] * 100, ls="--", color="#64748B", label=f"{best_baseline} (1-30)")
    ax.set_xticks(list(xs), ["A", "B", "C*", "D*"]); ax.set_ylabel("WAPE (%)")
    ax.set_title("Feature ablation (validation) — *uses observed weather"); ax.legend(fontsize=8)
    fig.tight_layout(); fig.savefig(FIG_DIR / "ablation.png"); plt.close(fig)

    last_o = test_origins[-1]
    lp = tp[tp["origin"] == last_o]
    hist = y.loc[last_o - pd.Timedelta(days=60): last_o]
    fig, ax = plt.subplots(figsize=(10, 3.8))
    ax.plot(hist.index, hist, color="#334155", lw=1, label="History")
    ax.plot(lp["date"], lp["y_true"], color="#334155", lw=1, ls=":", label="Actual (test)")
    ax.plot(lp["date"], lp["y_pred"], color=BRAND, lw=2, label=f"Forecast ({selected})")
    ax.fill_between(lp["date"], lp["lower"], lp["upper"], color=BRAND, alpha=0.18, label=f"{int(COVERAGE * 100)}% interval")
    ax.set_title(f"Test-period 30-day forecast from {last_o.date()} (RM)"); ax.legend(fontsize=8, loc="upper left")
    fig.tight_layout(); fig.savefig(FIG_DIR / "test_forecast.png"); plt.close(fig)

    # ---------------- 6. refit on all data & save
    final = CANDIDATES[selected][0]()
    final.fit(y, exog)
    test_sel = test_tbl[selected]
    metadata = {
        "synthetic_data": True,
        "target": "daily net_sales (RM), business level",
        "family": CANDIDATES[selected][1],
        "feature_set": getattr(final, "feature_set", None),
        "feature_names": getattr(final, "feature_names_", None),
        "params": DEFAULT_XGB_PARAMS if CANDIDATES[selected][1] == "xgboost" else None,
        "data_range": {"start": str(y.index.min().date()), "end": str(y.index.max().date())},
        "max_horizon": H,
        "evaluation_plan": {**plan.__dict__, "periods": {k: str(v.date()) for k, v in periods.items()},
                            "horizon": H, "val_origins": len(val_origins), "test_origins": len(test_origins)},
        "validation": val_tbl[selected],
        "test": test_sel,
        "best_baseline": {"name": best_baseline, "validation": val_tbl[best_baseline], "test": test_tbl[best_baseline]},
        "intervals": intervals.to_dict(),
        "interval_coverage": {"validation_in_sample": cov_val, "test": cov},
    }
    model_id = save_model(final, metadata)
    print(f"Saved model {model_id}")

    evaluation = {
        "selected_model": selected, "model_id": model_id, "best_baseline": best_baseline,
        "synthetic_data": True, "periods": metadata["evaluation_plan"]["periods"],
        "candidates": {n: {"family": CANDIDATES[n][1], "deployable": CANDIDATES[n][2], "note": CANDIDATES[n][3],
                           "validation": val_tbl[n], "test": test_tbl[n]} for n in CANDIDATES},
        "interval_coverage": metadata["interval_coverage"], "intervals": intervals.to_dict(),
    }
    EVAL_JSON.parent.mkdir(parents=True, exist_ok=True)
    EVAL_JSON.write_text(json.dumps(evaluation, indent=2, default=str), encoding="utf-8")

    # ---------------- 7. report
    L = ["# Model comparison & selection", "",
         "> **SYNTHETIC DATA.** These results show the evaluation pipeline works. "
         "They are not evidence of accuracy on real Malaysian F&B data.", "",
         "## Evaluation design", "",
         f"- Target: business-level daily net sales (RM). Closed days are excluded from scoring.",
         f"- Train ≤ {periods['train_end'].date()} · Validation {periods['val_start'].date()} → {periods['val_end'].date()} "
         f"({len(val_origins)} weekly origins) · Test {periods['test_start'].date()} → {periods['test_end'].date()} "
         f"({len(test_origins)} origins, evaluated once after selection).",
         f"- Each origin produces a {H}-day forecast using data up to the origin only. Models are refit at every origin. "
         "7-day metrics use lead times 1–7 of the same forecasts.",
         "- Selection rule: lowest validation WAPE (lead 1–30) among deployable candidates.", "",
         "## Validation results", "",
         "| Model | Deployable | WAPE 1–7 | MAE 1–7 | WAPE 1–30 | MAE 1–30 | Bias 1–30 |",
         "|---|---|---|---|---|---|---|"]
    for n in sorted(CANDIDATES, key=lambda k: val_tbl[k]["h1_30"]["wape"]):
        a, b = val_tbl[n]["h1_7"], val_tbl[n]["h1_30"]
        mark = " ✅" if n == selected else ""
        L.append(f"| {n}{mark} | {'yes' if CANDIDATES[n][2] else 'research only'} | {pct(a['wape'])} | {a['mae']:,.0f} | "
                 f"{pct(b['wape'])} | {b['mae']:,.0f} | {b['bias']:+,.0f} |")
    L += ["", "![WAPE by lead](model_selection/wape_by_lead.png)", "",
          "## Feature ablation (research question, Predictly.md §12)", "",
          "Same model (XGBoost, same hyper-parameters), same origins; only the feature set changes.", "",
          "| Set | Features | WAPE 1–7 | WAPE 1–30 | Δ vs A (1–30) | Origins better than A | Origins better than baseline |",
          "|---|---|---|---|---|---|---|"]
    base_a = val_tbl["xgboost_A"]["h1_30"]["wape"]
    for k in FEATURE_SETS:
        n = f"xgboost_{k}"
        w30 = val_tbl[n]["h1_30"]["wape"]
        vs_a = "—" if k == "A" else f"{win_rate(val[n], val['xgboost_A'], 30):.0%}"
        L.append(f"| {k} | {CANDIDATES[n][3]} | {pct(val_tbl[n]['h1_7']['wape'])} | {pct(w30)} | "
                 f"{(w30 - base_a) / base_a:+.1%} | {vs_a} | "
                 f"{win_rate(val[n], val[best_baseline], 30):.0%} |")
    L += ["", "![Ablation](model_selection/ablation.png)", "",
          "C and D use **observed** weather for future days, so they show the most weather could help, not what a deployed model would achieve. "
          "Promotions (D) are assumed to be planned in advance.", "",
          "## Selected model", "",
          f"**{selected}**. Best baseline: **{best_baseline}**.", "",
          "| Window | Model | WAPE 1–7 | WAPE 1–30 | MAE 1–30 |", "|---|---|---|---|---|"]
    for win, tbl in (("Validation", val_tbl), ("Test", test_tbl)):
        for n in (selected, best_baseline):
            L.append(f"| {win} | {n} | {pct(tbl[n]['h1_7']['wape'])} | {pct(tbl[n]['h1_30']['wape'])} | {tbl[n]['h1_30']['mae']:,.0f} |")
    L += ["", "### Test results for all candidates (reported only — selection was fixed beforehand)", "",
          "| Model | WAPE 1–7 | WAPE 1–30 |", "|---|---|---|"]
    for n in sorted(CANDIDATES, key=lambda k: test_tbl[k]["h1_30"]["wape"]):
        L.append(f"| {n} | {pct(test_tbl[n]['h1_7']['wape'])} | {pct(test_tbl[n]['h1_30']['wape'])} |")
    q = intervals.quantiles
    L += ["", "## Prediction intervals", "",
          f"Nominal coverage **{int(COVERAGE * 100)}%**. Method: empirical quantiles of actual/forecast ratios from the validation backtest, "
          "computed separately for each lead-time bucket (see `app/ml/intervals.py`).", "",
          "| Lead bucket | Lower × | Upper × | Residuals |", "|---|---|---|---|"]
    for k, (lo, hi) in q.items():
        L.append(f"| {k} | {lo:.3f} | {hi:.3f} | {intervals.n_per_bucket.get(k, 'reused')} |")
    L += ["", "| Window | Coverage | Mean width (RM) | n |", "|---|---|---|---|",
          f"| Validation (calibration, in-sample) | {pct(cov_val['coverage'])} | {cov_val['mean_width']:,.0f} | {cov_val['n']} |",
          f"| Test lead 1–7 | {pct(cov['h1_7']['coverage'])} | {cov['h1_7']['mean_width']:,.0f} | {cov['h1_7']['n']} |",
          f"| Test lead 1–30 | {pct(cov['h1_30']['coverage'])} | {cov['h1_30']['mean_width']:,.0f} | {cov['h1_30']['n']} |",
          "", "![Test forecast](model_selection/test_forecast.png)", "",
          "## Saved artifact", "",
          f"`artifacts/models/{model_id}/`: refit on all data ({y.index.min().date()} → {y.index.max().date()}). "
          "Metadata includes the feature list, parameters, evaluation plan, metrics and interval calibration.", "",
          "## Limitations", "",
          "- Synthetic data: the simulator's effects are exactly the features we test, so the gains here are optimistic.",
          "- Only ~3 occurrences of each lunar festival; festival effects are estimated from very few events.",
          "- Test window is 91 days (9 origins); metrics there have high variance.",
          "- 90-day horizon not evaluated yet; the saved model is limited to 30 days.",
          f"", f"_Runtime: {time.time() - t0:.0f}s_"]
    (REPORT_DIR / "model_selection.md").write_text("\n".join(L), encoding="utf-8")
    print(f"Report: {REPORT_DIR / 'model_selection.md'}  ({time.time() - t0:.0f}s)")


if __name__ == "__main__":
    main()
