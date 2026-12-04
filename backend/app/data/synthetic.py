"""Synthetic Malaysian cafe sales generator.

!! SYNTHETIC DATA — FOR PIPELINE DEVELOPMENT AND DEMOS ONLY !!
The effects below (weekend, Ramadan, festive, rain, promotion uplift) are
*assumptions baked into the simulator*. Any model that "discovers" them is
only recovering what we put in. Results on this data say nothing about real
Malaysian F&B businesses (see Predictly.md §10).

Output mimics a POS daily item-sales export:
    - one row per (date, product) with quantity > 0 (zero-sales items are absent)
    - days on which the outlet is closed have no rows at all
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from app.data.calendar_my import build_calendar


@dataclass(frozen=True)
class Product:
    product_id: str
    name: str
    category: str
    unit_price: float
    base_daily: float          # mean units/day on a normal weekday
    weekend_mult: float = 1.3
    rain_mult: float = 1.0     # multiplier on rainy days (hot drinks > 1, iced < 1)
    ramadan_mult: float = 0.8  # daytime cafe demand drops; iftar items may rise
    festive_mult: float = 1.1
    promo_elasticity: float = 2.0  # % uplift per % discount (simulated)


MENU: list[Product] = [
    Product("P001", "Kopi O", "Hot Drinks", 3.50, 45, 1.1, 1.25, 0.7),
    Product("P002", "Teh Tarik", "Hot Drinks", 4.00, 60, 1.2, 1.3, 0.75),
    Product("P003", "Latte", "Hot Drinks", 9.50, 30, 1.4, 1.2, 0.7),
    Product("P004", "Iced Milo", "Cold Drinks", 5.50, 40, 1.3, 0.7, 0.9),
    Product("P005", "Iced Lemon Tea", "Cold Drinks", 5.00, 35, 1.3, 0.65, 1.0),
    Product("P006", "Iced Latte", "Cold Drinks", 10.50, 28, 1.5, 0.7, 0.8),
    Product("P007", "Nasi Lemak Ayam", "Mains", 12.90, 38, 1.4, 1.0, 0.6),
    Product("P008", "Mee Goreng Mamak", "Mains", 10.90, 25, 1.3, 1.05, 0.65),
    Product("P009", "Chicken Chop", "Mains", 18.90, 15, 1.6, 1.0, 0.9, 1.15),
    Product("P010", "Roti Canai", "Mains", 2.50, 55, 1.3, 1.1, 0.55),
    Product("P011", "Kuih Lapis", "Desserts", 1.80, 30, 1.2, 1.0, 1.4, 1.3),
    Product("P012", "Pisang Goreng", "Desserts", 4.50, 20, 1.3, 1.2, 1.5, 1.2),
    Product("P013", "Burnt Cheesecake", "Desserts", 14.00, 10, 1.7, 1.0, 1.1, 1.6),
    Product("P014", "Curry Puff", "Snacks", 2.20, 35, 1.2, 1.1, 1.3, 1.2),
    Product("P015", "Kaya Toast", "Snacks", 5.90, 30, 1.3, 1.1, 0.6),
    Product("P016", "Murtabak", "Snacks", 9.00, 8, 1.2, 1.0, 2.5, 1.3),
]


def generate_weather(start: str, end: str, seed: int = 42) -> pd.DataFrame:
    """Synthetic KL-like daily weather (rain_mm, temp_max_c). SYNTHETIC."""
    rng = np.random.default_rng(seed)
    idx = pd.date_range(start, end, freq="D")
    month = idx.month.to_numpy()
    # Wetter inter-monsoon / NE monsoon months (Apr-May, Oct-Dec).
    wet = np.isin(month, [4, 5, 10, 11, 12])
    p_rain = np.where(wet, 0.65, 0.4)
    rains = rng.random(len(idx)) < p_rain
    rain_mm = np.where(rains, rng.gamma(1.6, 9.0, len(idx)), 0.0).round(1)
    temp = (33 - 0.08 * rain_mm + rng.normal(0, 0.8, len(idx))).round(1)
    return pd.DataFrame({"date": idx.date, "rain_mm": rain_mm, "temp_max_c": temp})


def generate_sales(
    start: str = "2023-01-01",
    end: str = "2025-11-30",
    outlet_id: str = "KL01",
    seed: int = 42,
    weather: pd.DataFrame | None = None,
) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    cal = build_calendar(start, end)
    if weather is None:
        weather = generate_weather(start, end, seed)
    w = weather.set_index(pd.to_datetime(weather["date"]))["rain_mm"].reindex(cal.index).fillna(0)
    rainy = (w > 10).to_numpy()

    n = len(cal)
    t = np.arange(n)
    # Business-level footfall: slow growth + mild yearly cycle + payday + noise.
    trend = 1.0 + 0.15 * t / 365.0
    yearly = 1.0 + 0.05 * np.sin(2 * np.pi * (cal.index.day_of_year.to_numpy() - 60) / 365.25)
    payday = np.where(cal["is_payday_window"].to_numpy() == 1, 1.06, 1.0)
    footfall_noise = rng.lognormal(0, 0.08, n)
    footfall = trend * yearly * payday * footfall_noise

    # Closures: Hari Raya day 1-2 and CNY day 1, plus a few random closures.
    hol = cal["holiday_name"].to_numpy()
    closed = np.isin(hol, ["Hari Raya Aidilfitri"])
    cny_first = (hol == "Chinese New Year") & (cal["days_to_cny"].to_numpy() == 0)
    closed |= cny_first
    closed |= rng.random(n) < 0.004

    weekend = cal["is_weekend"].to_numpy() == 1
    public_hol = cal["is_public_holiday"].to_numpy() == 1
    ramadan = cal["is_ramadan"].to_numpy() == 1
    festive = cal["is_festive_period"].to_numpy() == 1

    rows = []
    for p in MENU:
        lam = p.base_daily * footfall
        lam = lam * np.where(weekend | public_hol, p.weekend_mult, 1.0)
        lam = lam * np.where(rainy, p.rain_mult * 0.92, 1.0)
        lam = lam * np.where(ramadan, p.ramadan_mult, 1.0)
        lam = lam * np.where(festive, p.festive_mult, 1.0)

        promo = rng.random(n) < 0.07
        discount = np.where(promo, rng.choice([0.10, 0.15, 0.20], n), 0.0)
        lam = lam * (1 + p.promo_elasticity * discount)

        qty = rng.poisson(lam)
        qty[closed] = 0
        for i in np.nonzero(qty > 0)[0]:
            q = int(qty[i])
            rows.append((
                cal.index[i].date(), outlet_id, p.product_id, p.name, p.category,
                q, p.unit_price, float(discount[i]),
                round(q * p.unit_price * (1 - discount[i]), 2), int(promo[i]),
            ))

    df = pd.DataFrame(rows, columns=[
        "date", "outlet_id", "product_id", "product_name", "category",
        "quantity", "unit_price", "discount", "net_sales", "promotion_flag",
    ])
    return df.sort_values(["date", "product_id"]).reset_index(drop=True)
