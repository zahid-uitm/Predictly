"""Load the SYNTHETIC demo dataset as model-ready daily series."""

from __future__ import annotations

from dataclasses import dataclass

import pandas as pd

from app.core.config import get_settings
from app.data.preprocess import daily_outlet_sales, daily_product_sales
from app.data.synthetic import generate_sales, generate_weather
from app.data.validation import validate_sales_csv

SALES_FILE = "synthetic_sales_kl01.csv"
WEATHER_FILE = "synthetic_weather_kl.csv"


@dataclass
class DemoData:
    sales: pd.DataFrame            # validated line-level rows
    weather: pd.DataFrame          # date, rain_mm, temp_max_c
    daily: pd.DataFrame            # business-level daily table (continuous index)
    products: pd.DataFrame         # long (date, product_id) table

    @property
    def y_sales(self) -> pd.Series:
        """Daily net sales (RM); NaN on closed days."""
        return self.daily["net_sales"].rename("net_sales")

    @property
    def promo_share(self) -> pd.Series:
        return self.daily["promo_share"]

    def product_series(self, product_id: str, value: str = "quantity") -> pd.Series:
        p = self.products[self.products["product_id"] == product_id]
        return p.set_index("date")[value].rename(product_id).asfreq("D")

    def product_promo(self, product_id: str) -> pd.Series:
        p = self.products[self.products["product_id"] == product_id]
        return p.set_index("date")["promotion_flag"].asfreq("D")


def load_demo(regenerate: bool = False) -> DemoData:
    folder = get_settings().data_dir / "generated"
    sales_path, weather_path = folder / SALES_FILE, folder / WEATHER_FILE
    if regenerate or not sales_path.exists() or not weather_path.exists():
        folder.mkdir(parents=True, exist_ok=True)
        weather = generate_weather("2023-01-01", "2025-11-30")
        generate_sales(weather=weather).to_csv(sales_path, index=False)
        weather.to_csv(weather_path, index=False)

    res = validate_sales_csv(sales_path.read_bytes())
    if not res.ok:
        raise RuntimeError(f"Demo data failed validation: {res.summary()}")
    weather = pd.read_csv(weather_path, parse_dates=["date"])
    return DemoData(
        sales=res.data,
        weather=weather,
        daily=daily_outlet_sales(res.data),
        products=daily_product_sales(res.data),
    )
