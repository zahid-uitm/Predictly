"""Malaysian calendar features (scope: Kuala Lumpur / Federal Territory).

All features here are *known in advance*, so they are safe to use for future
forecast dates without leakage.

IMPORTANT: Islamic and lunar holiday dates depend on official announcements
(moon sighting) and states differ. The dates below are a best-effort reference
for 2023-2026 and MUST be verified against the official federal gazette /
https://www.kabinet.gov.my before being used for research conclusions.
Replacement ("cuti ganti") holidays are not included.
"""

from __future__ import annotations

from datetime import date, timedelta

import pandas as pd

# (date, name) -- national + Kuala Lumpur public holidays.
_FIXED_ANNUAL = [
    ((1, 1), "New Year's Day"),
    ((2, 1), "Federal Territory Day"),
    ((5, 1), "Labour Day"),
    ((8, 31), "National Day"),
    ((9, 16), "Malaysia Day"),
    ((12, 25), "Christmas Day"),
]

_VARIABLE: dict[str, list[str]] = {
    "Chinese New Year": ["2023-01-22", "2023-01-23", "2024-02-10", "2024-02-11",
                         "2025-01-29", "2025-01-30", "2026-02-17", "2026-02-18",
                         "2027-02-06", "2027-02-07"],
    "Thaipusam": ["2023-02-05", "2024-01-25", "2025-02-11", "2026-02-01", "2027-01-22"],
    "Nuzul Al-Quran": ["2023-04-08", "2024-03-28", "2025-03-18", "2026-03-07", "2027-02-25"],
    "Hari Raya Aidilfitri": ["2023-04-22", "2023-04-23", "2024-04-10", "2024-04-11",
                             "2025-03-31", "2025-04-01", "2026-03-21", "2026-03-22",
                             "2027-03-10", "2027-03-11"],
    "Wesak Day": ["2023-05-04", "2024-05-22", "2025-05-12", "2026-05-31", "2027-05-20"],
    "Agong's Birthday": ["2023-06-05", "2024-06-03", "2025-06-02", "2026-06-01", "2027-06-07"],
    "Hari Raya Haji": ["2023-06-29", "2024-06-17", "2025-06-07", "2026-05-27", "2027-05-17"],
    "Awal Muharram": ["2023-07-19", "2024-07-07", "2025-06-27", "2026-06-17", "2027-06-06"],
    "Maulidur Rasul": ["2023-09-28", "2024-09-16", "2025-09-05", "2026-08-25", "2027-08-15"],
    "Deepavali": ["2023-11-12", "2024-10-31", "2025-10-20", "2026-11-08", "2027-10-29"],
}

# First day of Ramadan (fasting month ends the day before Hari Raya Aidilfitri day 1).
_RAMADAN_START = ["2023-03-23", "2024-03-12", "2025-03-02", "2026-02-19", "2027-02-08"]

SUPPORTED_YEARS = range(2023, 2028)
# 2027 dates are PROVISIONAL estimates (not yet gazetted) -- verify before relying on them.
PROVISIONAL_YEARS = {2027}


def _to_date(s: str) -> date:
    return date.fromisoformat(s)


def public_holidays(start: date, end: date) -> dict[date, str]:
    """Return {date: holiday_name} for public holidays in [start, end]."""
    out: dict[date, str] = {}
    for year in range(start.year, end.year + 1):
        for (m, d), name in _FIXED_ANNUAL:
            out.setdefault(date(year, m, d), name)
    for name, days in _VARIABLE.items():
        for s in days:
            out.setdefault(_to_date(s), name)
    return {d: n for d, n in out.items() if start <= d <= end}


def ramadan_periods() -> list[tuple[date, date]]:
    """List of (first_day, last_day) of Ramadan, inclusive."""
    raya_day1 = sorted({_to_date(s) for s in _VARIABLE["Hari Raya Aidilfitri"]})
    # keep only the first day of each Raya pair
    firsts = [d for i, d in enumerate(raya_day1) if i == 0 or (d - raya_day1[i - 1]).days > 1]
    periods = []
    for start_s in _RAMADAN_START:
        start = _to_date(start_s)
        raya = next(d for d in firsts if d > start)
        periods.append((start, raya - timedelta(days=1)))
    return periods


def _days_to_next(d: date, events: list[date], cap: int = 60) -> int:
    future = [(e - d).days for e in events if e >= d]
    return min(min(future), cap) if future else cap


def build_calendar(start: date | str, end: date | str) -> pd.DataFrame:
    """Daily calendar feature table indexed by date for [start, end].

    Columns:
        day_of_week (0=Mon), is_weekend, month, day_of_month, week_of_year,
        is_public_holiday, holiday_name, is_ramadan, is_hari_raya_eve_week,
        is_cny_eve_week, is_festive_period, days_to_hari_raya, days_to_cny,
        is_payday_window
    """
    start = pd.Timestamp(start).date()
    end = pd.Timestamp(end).date()
    if start.year < SUPPORTED_YEARS.start or end.year >= SUPPORTED_YEARS.stop:
        raise ValueError(
            f"Calendar data only covers {SUPPORTED_YEARS.start}-{SUPPORTED_YEARS.stop - 1}; "
            f"requested {start}..{end}. Extend app/data/calendar_my.py first."
        )

    idx = pd.date_range(start, end, freq="D")
    df = pd.DataFrame(index=idx)
    df.index.name = "date"
    df["day_of_week"] = idx.day_of_week
    df["is_weekend"] = (idx.day_of_week >= 5).astype(int)
    df["month"] = idx.month
    df["day_of_month"] = idx.day
    df["week_of_year"] = idx.isocalendar().week.astype(int).to_numpy()

    hols = public_holidays(start, end)
    names = [hols.get(d.date(), "") for d in idx]
    df["holiday_name"] = names
    df["is_public_holiday"] = (df["holiday_name"] != "").astype(int)

    ram = ramadan_periods()
    df["is_ramadan"] = [int(any(a <= d.date() <= b for a, b in ram)) for d in idx]

    raya = _VARIABLE["Hari Raya Aidilfitri"]
    cny = _VARIABLE["Chinese New Year"]
    raya_firsts = sorted({_to_date(raya[i]) for i in range(0, len(raya), 2)})
    cny_firsts = sorted({_to_date(cny[i]) for i in range(0, len(cny), 2)})
    df["days_to_hari_raya"] = [_days_to_next(d.date(), raya_firsts) for d in idx]
    df["days_to_cny"] = [_days_to_next(d.date(), cny_firsts) for d in idx]
    df["is_hari_raya_eve_week"] = df["days_to_hari_raya"].between(1, 7).astype(int)
    df["is_cny_eve_week"] = df["days_to_cny"].between(1, 7).astype(int)
    df["is_festive_period"] = (
        df["is_hari_raya_eve_week"] | df["is_cny_eve_week"]
        | df["holiday_name"].isin(["Hari Raya Aidilfitri", "Chinese New Year", "Deepavali"]).astype(int)
    ).astype(int)
    # Many Malaysian employees are paid around the 25th to month-end.
    df["is_payday_window"] = ((idx.day >= 25) | (idx.day <= 2)).astype(int)
    return df
