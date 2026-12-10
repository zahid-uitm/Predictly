"""Validation of uploaded sales CSV files.

Design:
- The file may come from any POS: ``columns.py`` finds the header row and works out which column is the date,
  item, quantity and sales (or uses the mapping the owner confirmed). Values may carry "RM", commas and times.
- Missing required columns is a *fatal* error: nothing is imported.
- Row-level problems are reported with the original CSV line number
  (header = line 1) and the offending rows are excluded; valid rows are kept.
- Warnings do not drop rows (except exact duplicates, which are de-duplicated).
"""

from __future__ import annotations

import csv
from dataclasses import dataclass, field
from datetime import date
from typing import BinaryIO, Literal

import numpy as np
import pandas as pd

from app.data.columns import (
    FIELDS, Mapping, RawTable, apply_mapping, clean_number_series, detect_mapping, missing_required, parse_dates,
    read_table,
)

REQUIRED_COLUMNS = ["date", "product_id", "quantity", "net_sales"]
OPTIONAL_COLUMNS = [
    "transaction_id", "outlet_id", "product_name", "category", "unit_price",
    "discount", "promotion_flag", "stock_on_hand",
]
MAX_REPORTED_ISSUES = 500

Severity = Literal["error", "warning"]


@dataclass
class Issue:
    severity: Severity
    message: str
    line: int | None = None      # CSV line number (header is line 1)
    column: str | None = None
    value: str | None = None

    def to_dict(self) -> dict:
        return {k: v for k, v in self.__dict__.items() if v is not None}


@dataclass
class ValidationResult:
    data: pd.DataFrame
    issues: list[Issue] = field(default_factory=list)
    total_rows: int = 0
    fatal: bool = False
    error_count: int | None = None    # full counts (issues list may be truncated)
    warning_count: int | None = None
    mapping: dict | None = None       # which file column became which field (see Mapping.to_dict)
    notes: list[str] = field(default_factory=list)   # what was worked out, e.g. sales = quantity x price

    @property
    def errors(self) -> list[Issue]:
        return [i for i in self.issues if i.severity == "error"]

    @property
    def warnings(self) -> list[Issue]:
        return [i for i in self.issues if i.severity == "warning"]

    @property
    def ok(self) -> bool:
        return not self.fatal and len(self.data) > 0

    def summary(self) -> dict:
        d = self.data
        return {
            "ok": self.ok,
            "fatal": self.fatal,
            "total_rows": self.total_rows,
            "valid_rows": int(len(d)),
            "rejected_rows": int(self.total_rows - len(d)) if not self.fatal else self.total_rows,
            "error_count": self.error_count if self.error_count is not None else len(self.errors),
            "warning_count": self.warning_count if self.warning_count is not None else len(self.warnings),
            "date_min": d["date"].min().isoformat() if len(d) else None,
            "date_max": d["date"].max().isoformat() if len(d) else None,
            "products": int(d["product_id"].nunique()) if len(d) else 0,
            "columns": list(d.columns),
        }


def _num(s: pd.Series, errors: str = "coerce") -> pd.Series:
    """Numeric parse that always returns float64 (avoids nullable Int64 surprises)."""
    return pd.to_numeric(s.astype("object"), errors=errors).astype("float64")


def _parse_bool(s: pd.Series) -> pd.Series:
    mapping = {"1": 1, "0": 0, "true": 1, "false": 0, "yes": 1, "no": 0, "y": 1, "n": 0, "": 0}
    norm = s.astype("string").str.strip().str.lower().fillna("")
    norm = norm.str.replace(r"\.0$", "", regex=True)
    return norm.map(mapping)


def _samples(raw: pd.DataFrame) -> dict[str, str]:
    """The first filled-in value of each column, so the owner can tell the columns apart when choosing."""
    out = {}
    for c in raw.columns:
        filled = raw[c][raw[c].str.strip() != ""]
        out[str(c)] = str(filled.iloc[0])[:40] if len(filled) else ""
    return out


def _fatal(message: str, total: int, mapping: dict | None = None) -> ValidationResult:
    return ValidationResult(pd.DataFrame(), [Issue("error", message)], total, True, mapping=mapping)


def validate_sales(
    raw: pd.DataFrame,
    today: date | None = None,
    columns: dict[str, str] | None = None,
    lines: list[int] | None = None,
    source: str = "detected",
) -> ValidationResult:
    """Validate a raw (all-string) sales table.

    ``columns`` maps Predictly's fields to the file's columns (from the owner or a saved layout); without it the
    columns are detected. ``lines`` are the file line numbers of the rows (default: header on line 1).
    """
    today = today or date.today()
    raw = raw.reset_index(drop=True).astype(str)
    total = len(raw)
    headers = [str(c) for c in raw.columns]

    if columns is None:
        mapping = detect_mapping(raw)
    else:
        empty = {**Mapping(source=source).to_dict(headers), "samples": _samples(raw)}
        unknown_fields = [f for f in columns if f not in FIELDS]
        if unknown_fields:
            return _fatal(f"Unknown field(s): {', '.join(unknown_fields)}.", total)
        absent = [c for c in columns.values() if c not in raw.columns]
        if absent:
            return _fatal(f"Column(s) not in this file: {', '.join(absent)}.", total, empty)
        if len(set(columns.values())) < len(columns):
            return _fatal("The same column was chosen for two fields.", total, empty)
        mapping = Mapping(dict(columns), {f: "high" for f in columns}, source)
    mapping_info = mapping.to_dict(headers)
    mapping_info["samples"] = _samples(raw)

    missing = missing_required(mapping.columns)
    if missing:
        msg = f"Missing required column(s): {', '.join(missing)}. Required: {', '.join(REQUIRED_COLUMNS)}."
        return _fatal(msg, total, mapping_info)
    if total == 0:
        return ValidationResult(pd.DataFrame(columns=REQUIRED_COLUMNS), [Issue("error", "File contains no data rows.")],
                                0, True, mapping=mapping_info)

    applied = apply_mapping(raw, mapping.columns)
    df = applied.frame
    issues: list[Issue] = []
    lines_s = pd.Series(lines if lines is not None else np.arange(total) + 2, index=df.index)
    skip = pd.Series(False, index=df.index)
    if applied.totals_rows:
        # A report's "Total" line is not a sale and not a problem: leave it out of the line count too.
        skip.iloc[applied.totals_rows] = True
        total -= len(applied.totals_rows)
        issues.append(Issue("warning", f"{len(applied.totals_rows)} total line(s) skipped."))

    df = df[~skip].astype("string").apply(lambda c: c.str.strip())
    lines = lines_s[~skip]
    bad = pd.Series(False, index=df.index)

    def flag(mask: pd.Series, column: str, message: str, severity: Severity = "error") -> None:
        nonlocal bad
        mask = mask.fillna(False).astype(bool)
        if not mask.any():
            return
        if severity == "error":
            bad |= mask
        for i in df.index[mask]:
            issues.append(Issue(severity, message, int(lines[i]), column, None if column not in df else str(raw_vals.at[i, column])))

    raw_vals = df.copy()

    # --- date
    parsed_date = parse_dates(df["date"])
    flag(parsed_date.isna(), "date", "Invalid or missing date (e.g. 2025-06-30, 30/06/2025 or 30 Jun 2025).")
    flag(parsed_date.dt.date > today, "date", "Date is in the future.")

    # --- product_id
    flag(df["product_id"].fillna("").eq(""), "product_id", "Missing product_id.")

    # --- numeric required
    qty = clean_number_series(df["quantity"])
    sales = clean_number_series(df["net_sales"])
    flag(qty.isna(), "quantity", "Quantity must be a number.")
    flag(sales.isna(), "net_sales", "net_sales must be a number.")
    flag((sales < 0) & (qty >= 0), "net_sales", "Negative net_sales with non-negative quantity.")
    flag(qty < 0, "quantity", "Negative quantity treated as a return/refund.", "warning")

    out = pd.DataFrame({
        "date": parsed_date.dt.date,
        "product_id": df["product_id"],
        "quantity": qty,
        "net_sales": sales,
    })

    # --- optional
    if "unit_price" in df:
        up = clean_number_series(df["unit_price"])
        flag(df["unit_price"].ne("") & (up.isna() | (up < 0)), "unit_price", "unit_price must be a non-negative number.")
        out["unit_price"] = up
    if "discount" in df:
        disc = _num(df["discount"].str.rstrip("%"), errors="coerce").fillna(0.0)
        pct = (disc > 1) & (disc <= 100)
        flag(pct, "discount", "Discount > 1 interpreted as a percentage (e.g. 15 -> 0.15).", "warning")
        disc = disc.where(~pct, disc / 100)
        flag((disc < 0) | (disc > 1), "discount", "Discount must be between 0 and 1 (or 0-100%).")
        out["discount"] = disc
    if "promotion_flag" in df:
        pf = _parse_bool(df["promotion_flag"])
        flag(pf.isna(), "promotion_flag", "promotion_flag must be 0/1, true/false or yes/no.")
        out["promotion_flag"] = pf
    if "stock_on_hand" in df:
        soh = clean_number_series(df["stock_on_hand"])
        flag(df["stock_on_hand"].ne("") & soh.isna(), "stock_on_hand", "stock_on_hand must be a number.")
        out["stock_on_hand"] = soh
    for col in ("transaction_id", "outlet_id", "product_name", "category"):
        if col in df:
            out[col] = df[col].replace("", pd.NA)
    if "outlet_id" not in out:
        out["outlet_id"] = "DEFAULT"
    else:
        out["outlet_id"] = out["outlet_id"].fillna("DEFAULT")

    valid = out[~bad].copy()

    # --- exact duplicates (warning, de-duplicated)
    dup = valid.duplicated(keep="first")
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

    valid["date"] = pd.to_datetime(valid["date"]).dt.date if len(valid) else valid["date"]
    valid = valid.sort_values(["date", "product_id"]).reset_index(drop=True)
    return ValidationResult(valid, issues, total, fatal=False, error_count=n_err, warning_count=n_warn,
                            mapping=mapping_info, notes=applied.notes)


def validate_sales_csv(
    content: bytes | BinaryIO,
    today: date | None = None,
    columns: dict[str, str] | None = None,
    source: str = "detected",
) -> ValidationResult:
    table = read_sales_file(content)
    if isinstance(table, ValidationResult):
        return table
    return validate_sales_table(table, today=today, columns=columns, source=source)


def read_sales_file(content: bytes | BinaryIO) -> RawTable | ValidationResult:
    """The file as a table of strings, or a fatal result saying why it cannot be read."""
    if not isinstance(content, (bytes, bytearray)):
        content = content.read()
    try:
        return read_table(content)
    except (ValueError, csv.Error) as exc:
        return ValidationResult(pd.DataFrame(), [Issue("error", f"Could not read CSV: {exc}")], 0, True)


def validate_sales_table(
    table: RawTable,
    today: date | None = None,
    columns: dict[str, str] | None = None,
    source: str = "detected",
) -> ValidationResult:
    res = validate_sales(table.frame, today=today, columns=columns, lines=table.lines, source=source)
    if table.skipped_title_lines:
        res.notes.insert(0, f"Skipped {table.skipped_title_lines} title line(s) above the column names.")
    return res
