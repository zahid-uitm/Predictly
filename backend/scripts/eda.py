"""Exploratory data analysis of the SYNTHETIC demo dataset.

Writes charts + a markdown summary to backend/reports/eda/.

Usage (from backend/):
    .venv\\Scripts\\python -m scripts.eda
"""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from statsmodels.graphics.tsaplots import plot_acf  # noqa: E402

from app.data.calendar_my import build_calendar, ramadan_periods  # noqa: E402
from app.data.demo import load_demo  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "reports" / "eda"
plt.rcParams.update({"figure.dpi": 110, "axes.grid": True, "grid.alpha": 0.3, "axes.spines.top": False,
                     "axes.spines.right": False})
BRAND = "#0F766E"


def _save(fig, name: str) -> str:
    fig.tight_layout()
    fig.savefig(OUT / name)
    plt.close(fig)
    return name


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    demo = load_demo()
    daily, sales = demo.daily, demo.sales
    y = daily["net_sales"]
    cal = build_calendar(daily.index.min(), daily.index.max())
    w = demo.weather.set_index("date").reindex(daily.index)
    charts: dict[str, str] = {}
    lines: list[str] = []

    # ---------- 1. data quality
    open_days = int(daily["is_open"].sum())
    closed = daily.index[daily["is_open"] == 0]
    prod = demo.products
    zero_share = float((prod.loc[prod["is_open"] == 1, "quantity"] == 0).mean())
    lines += [
        "## 1. Data overview & quality",
        "",
        "| Item | Value |", "|---|---|",
        f"| Date range | {daily.index.min().date()} → {daily.index.max().date()} ({len(daily)} days) |",
        f"| Open / closed days | {open_days} / {len(closed)} |",
        f"| Products / categories | {sales['product_id'].nunique()} / {sales['category'].nunique()} |",
        f"| Line rows | {len(sales):,} |",
        f"| Total net sales | RM {sales['net_sales'].sum():,.0f} |",
        f"| Mean daily net sales (open days) | RM {y.mean():,.0f} (sd {y.std():,.0f}) |",
        f"| Product-days with zero sales (open days) | {zero_share:.1%} |",
        "",
        "Closed dates: " + ", ".join(str(d.date()) for d in closed),
        "",
    ]

    # ---------- 2. daily trend
    fig, ax = plt.subplots(figsize=(11, 4))
    ax.plot(y.index, y, lw=0.6, color="#94A3B8", label="Daily net sales")
    ax.plot(y.index, y.rolling(28, min_periods=14).mean(), lw=2, color=BRAND, label="28-day mean")
    for a, b in ramadan_periods():
        if pd.Timestamp(a) <= y.index.max():
            ax.axvspan(a, b, color="#F59E0B", alpha=0.15, lw=0)
    ax.scatter(closed, np.zeros(len(closed)) + y.min() * 0.9, marker="x", color="#DC2626", label="Closed", zorder=3)
    ax.set_title("Daily net sales (RM) — shaded = Ramadan")
    ax.legend(loc="upper left", fontsize=8)
    charts["trend"] = _save(fig, "01_daily_trend.png")

    # ---------- 3. weekday & month
    fig, axes = plt.subplots(1, 2, figsize=(11, 3.6))
    dow = y.groupby(y.index.day_of_week).agg(["mean", "std"])
    axes[0].bar(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], dow["mean"], yerr=dow["std"], color=BRAND, alpha=0.85, capsize=3)
    axes[0].set_title("Mean daily sales by weekday (± sd)")
    monthly = y.resample("MS").sum()
    axes[1].bar(monthly.index, monthly / 1000, width=20, color=BRAND, alpha=0.85)
    axes[1].set_title("Monthly net sales (RM '000)")
    charts["seasonality"] = _save(fig, "02_weekday_month.png")
    lines += ["## 2. Trend & seasonality", "", f"![trend]({charts['trend']})", "", f"![seasonality]({charts['seasonality']})", ""]
    wk = dow["mean"]
    lines.append(f"- Weekend (Sat/Sun) mean is **{wk[[5, 6]].mean() / wk[:5].mean() - 1:+.0%}** vs weekdays.")
    yearly = y.groupby(y.index.year).mean()
    lines.append("- Mean daily sales by year: " + ", ".join(f"{k}: RM {v:,.0f}" for k, v in yearly.items()) + ".")
    lines.append("")

    # ---------- 4. ACF
    fig, ax = plt.subplots(figsize=(11, 3.2))
    plot_acf(y.dropna(), lags=60, ax=ax, color=BRAND, vlines_kwargs={"colors": BRAND})
    ax.set_title("Autocorrelation of daily net sales (60 lags)")
    charts["acf"] = _save(fig, "03_acf.png")
    lines += ["## 3. Autocorrelation", "", f"![acf]({charts['acf']})", "",
              "Peaks at multiples of 7 confirm strong weekly seasonality → weekly lags / seasonal-naive baseline.", ""]

    # ---------- 5. effect analysis (detrended, weekday-adjusted)
    # ratio = actual / (mean of same weekday over a centred ±4-week window)
    ref = pd.concat([y.shift(k) for k in (-28, -21, -14, -7, 7, 14, 21, 28)], axis=1).median(axis=1)
    ratio = (y / ref).rename("ratio")
    frame = pd.DataFrame({"ratio": ratio}).join(cal).join(w[["rain_mm"]])
    frame["promo_share"] = daily["promo_share"]

    def eff(mask, label):
        a, b = frame.loc[mask, "ratio"].dropna(), frame.loc[~mask, "ratio"].dropna()
        return f"| {label} | {len(a)} | {a.mean() / b.mean() - 1:+.1%} |"

    lines += [
        "## 4. Calendar, weather and promotion effects (descriptive)",
        "",
        "Ratio of each day's sales to the median of the same weekday ±4 weeks (removes trend & weekday). "
        "These are **correlations in synthetic data**, not causal effects.",
        "",
        "| Condition | Days | Difference vs other days |", "|---|---|---|",
        eff(frame["is_ramadan"] == 1, "Ramadan"),
        eff(frame["is_hari_raya_eve_week"] == 1, "Week before Hari Raya"),
        eff(frame["is_cny_eve_week"] == 1, "Week before CNY"),
        eff((frame["is_public_holiday"] == 1) & (frame["is_weekend"] == 0), "Weekday public holiday"),
        eff(frame["is_payday_window"] == 1, "Payday window (25th–2nd)"),
        eff(frame["rain_mm"] > 10, "Rainy day (>10 mm)"),
        eff(frame["promo_share"] > frame["promo_share"].median(), "Above-median promo share"),
        "",
    ]

    # ---------- 6. products & categories
    by_prod = sales.groupby(["product_id", "product_name", "category"]).agg(
        qty=("quantity", "sum"), revenue=("net_sales", "sum")).reset_index().sort_values("revenue", ascending=False)
    by_cat = sales.groupby("category")["net_sales"].sum().sort_values()
    fig, axes = plt.subplots(1, 2, figsize=(11, 4))
    axes[0].barh(by_cat.index, by_cat / 1000, color=BRAND)
    axes[0].set_title("Revenue by category (RM '000)")
    top = by_prod.head(10).iloc[::-1]
    axes[1].barh(top["product_name"], top["revenue"] / 1000, color="#14B8A6")
    axes[1].set_title("Top 10 products by revenue (RM '000)")
    charts["products"] = _save(fig, "04_products.png")

    # Per-product rain sensitivity (hot vs cold drinks) — product-level ratios
    pq = prod.pivot(index="date", columns="product_id", values="quantity")
    pref = pd.concat([pq.shift(k) for k in (-28, -21, -14, -7, 7, 14, 21, 28)]).groupby(level=0).median()
    rainy = (w["rain_mm"] > 10).reindex(pq.index)
    rain_eff = ((pq / pref)[rainy].mean() / (pq / pref)[~rainy].mean() - 1).rename("rain_effect")
    names = by_prod.set_index("product_id")["product_name"]
    re_tbl = rain_eff.sort_values()
    lines += ["## 5. Products", "", f"![products]({charts['products']})", "",
              "| Product | Category | Units | Revenue (RM) | Rainy-day difference |", "|---|---|---|---|---|"]
    for _, r in by_prod.iterrows():
        lines.append(f"| {r['product_name']} | {r['category']} | {r['qty']:,.0f} | {r['revenue']:,.0f} | {rain_eff[r['product_id']]:+.0%} |")
    lines += ["", f"Most rain-sensitive (negative): {names[re_tbl.index[0]]} ({re_tbl.iloc[0]:+.0%}); "
              f"most rain-favoured: {names[re_tbl.index[-1]]} ({re_tbl.iloc[-1]:+.0%}).", ""]

    # ---------- 7. anomalies
    robust = (ratio - ratio.median()).abs() / (1.4826 * (ratio - ratio.median()).abs().median())
    anomalies = frame.loc[robust > 3.5].assign(z=robust[robust > 3.5])
    lines += ["## 6. Anomalies (robust z > 3.5 on weekday-adjusted ratio)", ""]
    if anomalies.empty:
        lines.append("None detected.")
    else:
        lines += ["| Date | Ratio | Holiday | Ramadan |", "|---|---|---|---|"]
        for d, r in anomalies.iterrows():
            lines.append(f"| {d.date()} | {r['ratio']:.2f} | {r['holiday_name'] or '-'} | {'yes' if r['is_ramadan'] else '-'} |")
    lines.append("")

    lines += [
        "## 7. Implications for modelling",
        "",
        "- Strong weekly seasonality → seasonal-naive(7) is the key baseline; include weekday & weekly lags.",
        "- Upward trend → tree models cannot extrapolate level; rely on recent lags/rolling means (or detrend).",
        "- Closed days are NaN (not zero) and are excluded from scoring.",
        "- Ramadan, festive weeks, rain and promotions show visible effects → test them via the A–D ablation (Predictly.md §12).",
        "- Lunar-calendar festivals move ~11 days/year; with ~3 years of data each festival is observed only ~3 times.",
        "",
    ]

    header = ["# Predictly — EDA report", "",
              "> **SYNTHETIC DATA.** All patterns below were generated by `app/data/synthetic.py`. "
              "They validate the analysis pipeline, not real Malaysian F&B behaviour.", ""]
    (OUT / "eda_report.md").write_text("\n".join(header + lines), encoding="utf-8")
    print(f"EDA report written to {OUT / 'eda_report.md'}")


if __name__ == "__main__":
    main()
