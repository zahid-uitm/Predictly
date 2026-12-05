"""Per-product unit forecasts: statuses, leakage, forecasts and ranges."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from app.data.preprocess import daily_outlet_sales
from app.data.synthetic import generate_sales
from app.ml import product_forecast as pf


def _with_odd_products(df: pd.DataFrame) -> pd.DataFrame:
    """Add a rare seller, a product launched 3 weeks before the end and one discontinued 6 weeks before."""
    rng = np.random.default_rng(0)
    dates = pd.Series(sorted(df["date"].unique()))
    end = dates.max()

    def rows(pid, name, days, qty):
        return pd.DataFrame({"date": days, "outlet_id": "KL01", "product_id": pid, "product_name": name,
                             "category": "Test", "quantity": qty, "net_sales": qty * 5.0, "unit_price": 5.0})

    rare_days = dates[rng.random(len(dates)) < 0.2]
    new_days = dates[dates > end - pd.Timedelta(days=21)]
    old_days = dates[dates < end - pd.Timedelta(days=42)]
    extra = [rows("RARE", "Rare cake", rare_days, 1),
             rows("NEW", "New drink", new_days, 10),
             rows("OLD", "Old snack", old_days, 10)]
    return pd.concat([df, *extra], ignore_index=True)


@pytest.fixture(scope="module")
def trained():
    df = _with_odd_products(generate_sales("2024-06-01", "2025-06-30", seed=5))
    y = daily_outlet_sales(df)["net_sales"]
    fc, meta = pf.train_products(df, y)
    return df, y, fc, meta


def test_statuses(trained):
    _, _, fc, meta = trained
    assert fc.status["RARE"] == "share"
    assert fc.status["NEW"] == "too_new"
    assert fc.status["OLD"] == "inactive"
    regular = [p for p in fc.products if p.startswith("P")]
    assert all(fc.status[p] in ("model", "weekday", "unpredictable") for p in regular)
    assert sum(fc.status[p] in ("model", "weekday") for p in regular) >= len(regular) - 2
    assert sum(meta["counts"].values()) == len(fc.products)


def test_method_choice_is_made_on_validation_not_test(trained):
    _, _, fc, meta = trained
    for p, info in meta["products"].items():
        v = info["validation"]
        if fc.status[p] == "model":
            assert v["wape"] < v["baseline_wape"]
        elif fc.status[p] == "weekday":
            assert v["wape"] >= v["baseline_wape"]


def test_forecasts_and_ranges(trained):
    _, y, fc, _ = trained
    future = pd.date_range(fc.data_end + pd.Timedelta(days=1), periods=7, freq="D")
    biz = pd.Series(float(y.dropna().iloc[-28:].mean()), index=future)
    out = fc.predict(7, biz)
    assert set(out) == {p for p in fc.products if fc.status[p] in ("model", "weekday", "share")}
    for p, f in out.items():
        assert list(f["date"]) == list(future) and (f["yhat"] >= 0).all()
        if fc.status[p] != "share":
            assert (f["lower"] <= f["yhat"] + 1e-9).all() and (f["yhat"] <= f["upper"] + 1e-9).all()
        else:
            assert "lower" not in f  # rough estimate, no range
    # busy products forecast in a sensible band around their recent level
    for p in [p for p in out if fc.status[p] in ("model", "weekday")]:
        recent = fc.history[p].iloc[-28:].mean()
        assert 0.4 * recent < out[p]["yhat"].mean() < 2.0 * recent
    with pytest.raises(ValueError):
        fc.predict(pf.HORIZON + 1)


def test_share_needs_business_forecast(trained):
    _, _, fc, _ = trained
    assert "RARE" not in fc.predict(7, None)


def test_features_never_use_sales_after_the_origin(trained):
    df, _, _, _ = trained
    q = pf.wide_units(df)
    o = len(q) - 40
    base = pf._rows(pf._stats(q), np.array([o]))
    changed = q.copy()
    changed.iloc[o + 1:] = changed.iloc[o + 1:] * 3 + 7
    after = pf._rows(pf._stats(changed), np.array([o]))
    for c in pf.FEATURES + ["level", "baseline"]:
        np.testing.assert_array_equal(base[c], after[c], err_msg=c)
    assert not np.array_equal(np.nan_to_num(base["y"]), np.nan_to_num(after["y"]))


def test_short_history_is_refused():
    df = generate_sales("2025-03-01", "2025-05-31", seed=1)  # 92 days
    with pytest.raises(pf.NotEnoughHistory):
        pf.train_products(df, daily_outlet_sales(df)["net_sales"])
