"""Generate the SYNTHETIC demo dataset.

Usage (from backend/):
    .venv\\Scripts\\python -m scripts.generate_synthetic_data
"""

from __future__ import annotations

import argparse
from pathlib import Path

from app.data.synthetic import generate_sales, generate_weather

OUT = Path(__file__).resolve().parents[1] / "data" / "generated"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--start", default="2023-01-01")
    ap.add_argument("--end", default="2025-11-30")
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    OUT.mkdir(parents=True, exist_ok=True)
    weather = generate_weather(args.start, args.end, args.seed)
    sales = generate_sales(args.start, args.end, seed=args.seed, weather=weather)
    weather.to_csv(OUT / "synthetic_weather_kl.csv", index=False)
    sales.to_csv(OUT / "synthetic_sales_kl01.csv", index=False)
    print(f"[SYNTHETIC] {len(sales):,} sales rows, {sales['date'].nunique()} trading days, "
          f"{sales['product_id'].nunique()} products -> {OUT}")
    print(f"[SYNTHETIC] total net sales RM {sales['net_sales'].sum():,.2f}")


if __name__ == "__main__":
    main()
