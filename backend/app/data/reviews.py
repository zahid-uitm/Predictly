"""Checks for uploaded customer-review files (exports from Google, Facebook, GrabFood, a feedback form...).

Like sales files, the columns are recognised automatically (``columns.py``): the review date, the written review,
the star rating, the platform's review id and the platform. A row needs a valid date and at least a rating or some
text. Reviewer names are never read into Predictly, even when the file has them.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from datetime import date

import numpy as np
import pandas as pd

from app.data.columns import (
    Mapping, RawTable, Schema, detect_mapping, normalise_name, parse_dates, parse_number, parse_rating,
)
from app.data.validation import MAX_REPORTED_ISSUES, Issue

REVIEW_FIELDS = ["date", "text", "rating", "review_id", "platform"]
REVIEW_SCHEMA = Schema(
    fields=REVIEW_FIELDS,
    names={
        "date": {"date", "review date", "reviewed at", "reviewed on", "posted", "posted on", "posted at", "date posted",
                 "published", "published at", "created", "created at", "submitted", "submitted at", "time",
                 "timestamp", "datetime", "review datetime", "review time", "tarikh", "tarikh ulasan"},
        "text": {"review", "review text", "review content", "review body", "text", "comment", "comments", "feedback",
                 "content", "message", "body", "remarks", "review comment", "customer feedback", "what did you think",
                 "ulasan", "komen", "maklum balas", "catatan", "pendapat"},
        "rating": {"rating", "ratings", "stars", "star", "star rating", "score", "overall rating", "review rating",
                   "rate", "overall", "penilaian", "bintang", "markah"},
        "review_id": {"review id", "id", "review no", "review number", "reference", "ref", "feedback id"},
        "platform": {"source", "platform", "site", "channel", "website", "app", "sumber", "saluran"},
    },
    keywords={
        "date": {"date", "posted", "published", "datetime", "timestamp", "tarikh"},
        "text": {"review", "comment", "comments", "feedback", "text", "ulasan", "komen", "message"},
        "rating": {"rating", "stars", "star", "score", "bintang", "penilaian", "markah"},
        "review_id": {"id"},
        "platform": {"source", "platform", "channel", "sumber"},
    },
    kind={"date": "date", "text": "longtext", "rating": "rating", "review_id": "any", "platform": "text"},
    by_content=("date", "text"),
)

MAX_TEXT = 5000
DEFAULT_SOURCE = "upload"
_PERSON = re.compile(r"(?i)\b(author|reviewer|reviewed by|user ?name|customer name|name|nama|pelanggan|profile)\b")


def missing_review_fields(fields: dict[str, str]) -> list[str]:
    out = []
    if "date" not in fields:
        out.append("date")
    if "text" not in fields and "rating" not in fields:
        out.append("text")
    return out


@dataclass
class ReviewCheck:
    data: pd.DataFrame                    # date, text, rating, review_id, platform
    issues: list[Issue] = field(default_factory=list)
    total_rows: int = 0
    fatal: bool = False
    error_count: int | None = None
    warning_count: int | None = None
    mapping: dict | None = None
    notes: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.fatal and len(self.data) > 0

    def summary(self) -> dict:
        d = self.data
        rated = d["rating"].dropna() if len(d) else pd.Series(dtype=float)
        return {
            "ok": self.ok,
            "fatal": self.fatal,
            "total_rows": self.total_rows,
            "valid_rows": int(len(d)),
            "rejected_rows": self.total_rows if self.fatal else int(self.total_rows - len(d)),
            "error_count": self.error_count if self.error_count is not None else sum(i.severity == "error" for i in self.issues),
            "warning_count": self.warning_count if self.warning_count is not None else sum(i.severity == "warning" for i in self.issues),
            "date_min": d["date"].min().isoformat() if len(d) else None,
            "date_max": d["date"].max().isoformat() if len(d) else None,
            "with_text": int(d["text"].notna().sum()) if len(d) else 0,
            "with_rating": int(len(rated)),
            "avg_rating": round(float(rated.mean()), 2) if len(rated) else None,
        }


def _samples(raw: pd.DataFrame) -> dict[str, str]:
    out = {}
    for c in raw.columns:
        filled = raw[c][raw[c].str.strip() != ""]
        out[str(c)] = str(filled.iloc[0])[:60] if len(filled) else ""
    return out


def _fatal(message: str, total: int, mapping: dict | None) -> ReviewCheck:
    return ReviewCheck(pd.DataFrame(columns=REVIEW_FIELDS), [Issue("error", message)], total, True, mapping=mapping)


def ratings(values: pd.Series) -> tuple[pd.Series, bool]:
    """Ratings on a 1-5 scale. A column of plain scores up to 10 is read as out of 10 and halved."""
    plain = values.map(parse_number)
    out_of_ten = bool(plain.notna().any() and 5 < plain.max() <= 10 and
                      not values.str.contains(r"/|out of|daripada|★|star|bintang", case=False, regex=True).any())
    if out_of_ten:
        return plain.map(lambda x: np.nan if pd.isna(x) or x < 0 or x > 10 else max(1.0, x / 2)), True
    return values.map(lambda v: parse_rating(v) if parse_rating(v) is not None else np.nan).astype("float64"), False


def dedupe_key(source: str, review_id: str | None, day: date, rating: float | None, text: str | None) -> str:
    """The same review gets the same key however often it is uploaded."""
    if review_id:
        base = f"id|{source}|{review_id}"
    else:
        words = re.sub(r"\s+", " ", (text or "").strip().lower())
        base = f"row|{day.isoformat()}|{'' if rating is None else round(rating, 1)}|{words}"
    return hashlib.sha1(base.encode()).hexdigest()


def check_reviews(
    table: RawTable,
    today: date | None = None,
    columns: dict[str, str] | None = None,
    source: str = "detected",
) -> ReviewCheck:
    """Validate a review file read by ``columns.read_table``; ``columns`` is the owner's (or a saved) choice."""
    today = today or date.today()
    raw = table.frame.reset_index(drop=True).astype(str)
    total = len(raw)
    headers = [str(c) for c in raw.columns]
    samples = _samples(raw)

    if columns is None:
        mapping = detect_mapping(raw, REVIEW_SCHEMA)
    else:
        empty = {**Mapping(source=source).to_dict(headers), "samples": samples}
        bad = [f for f in columns if f not in REVIEW_FIELDS]
        if bad:
            return _fatal(f"Unknown field(s): {', '.join(bad)}.", total, None)
        absent = [c for c in columns.values() if c not in raw.columns]
        if absent:
            return _fatal(f"Column(s) not in this file: {', '.join(absent)}.", total, empty)
        if len(set(columns.values())) < len(columns):
            return _fatal("The same column was chosen for two fields.", total, empty)
        mapping = Mapping(dict(columns), {f: "high" for f in columns}, source)
    info = {**mapping.to_dict(headers), "samples": samples}

    missing = missing_review_fields(mapping.columns)
    if missing:
        return _fatal(f"Missing required column(s): {', '.join(missing)}. Required: date, and review text or rating.",
                      total, info)
    if total == 0:
        return _fatal("File contains no data rows.", 0, info)

    notes: list[str] = []
    if table.skipped_title_lines:
        notes.append(f"Skipped {table.skipped_title_lines} title line(s) above the column names.")
    if any(_PERSON.search(normalise_name(h)) for h in info["unused"]):
        notes.append("Reviewer names are not stored.")

    f = mapping.columns
    lines = pd.Series(table.lines if table.lines else list(np.arange(total) + 2), index=raw.index)
    issues: list[Issue] = []
    bad = pd.Series(False, index=raw.index)

    def flag(mask: pd.Series, column: str | None, message: str, severity: str = "error") -> None:
        nonlocal bad
        mask = mask.fillna(False).astype(bool)
        if not mask.any():
            return
        if severity == "error":
            bad |= mask
        for i in raw.index[mask]:
            value = raw.at[i, f[column]] if column in f else None
            issues.append(Issue(severity, message, int(lines[i]), column, None if value is None else str(value)[:80]))

    day = parse_dates(raw[f["date"]])
    flag(day.isna(), "date", "Invalid or missing date (e.g. 2025-06-30, 30/06/2025 or 30 Jun 2025).")
    flag(day.dt.date > today, "date", "Date is in the future.")

    if "text" in f:
        text = raw[f["text"]].str.strip().replace("", np.nan)
        long = text.str.len() > MAX_TEXT
        flag(long, None, f"Review text cut to {MAX_TEXT} characters.", "warning")
        text = text.where(~long, text.str.slice(0, MAX_TEXT))
    else:
        text = pd.Series(np.nan, index=raw.index, dtype="object")

    if "rating" in f:
        given = raw[f["rating"]].str.strip() != ""
        stars, out_of_ten = ratings(raw[f["rating"]].str.strip())
        flag(given & stars.isna(), "rating", "Rating must be between 1 and 5 stars.")
        if out_of_ten:
            notes.append("Ratings out of 10 were changed to 1-5 stars.")
    else:
        stars = pd.Series(np.nan, index=raw.index, dtype="float64")
        given = pd.Series(False, index=raw.index)

    flag(text.isna() & ~given, None, "Review has no text and no rating.")

    platform = (raw[f["platform"]].str.strip().str.lower().str.slice(0, 30).replace("", DEFAULT_SOURCE)
                if "platform" in f else pd.Series(DEFAULT_SOURCE, index=raw.index))
    review_id = (raw[f["review_id"]].str.strip().str.slice(0, 200).replace("", np.nan)
                 if "review_id" in f else pd.Series(np.nan, index=raw.index, dtype="object"))

    out = pd.DataFrame({"date": day.dt.date, "text": text, "rating": stars, "review_id": review_id,
                        "platform": platform})
    valid = out[~bad].copy()

    keys = [dedupe_key(r.platform, None if pd.isna(r.review_id) else r.review_id, r.date,
                       None if pd.isna(r.rating) else float(r.rating), None if pd.isna(r.text) else r.text)
            for r in valid.itertuples()]
    valid["dedupe_key"] = keys
    dup = valid["dedupe_key"].duplicated(keep="first")
    if dup.any():
        issues.append(Issue("warning", f"{int(dup.sum())} exact duplicate row(s) removed."))
        for i in valid.index[dup][:50]:
            issues.append(Issue("warning", "Exact duplicate row removed.", int(lines[i])))
        valid = valid[~dup]

    n_err = sum(i.severity == "error" for i in issues)
    n_warn = len(issues) - n_err
    if len(issues) > MAX_REPORTED_ISSUES:
        extra = len(issues) - MAX_REPORTED_ISSUES
        issues = issues[:MAX_REPORTED_ISSUES] + [Issue("warning", f"... {extra} more issue(s) not shown.")]

    valid = valid.sort_values("date", kind="stable").reset_index(drop=True)
    return ReviewCheck(valid, issues, total, False, n_err, n_warn, info, notes)
