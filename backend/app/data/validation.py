"""Validation of uploaded sales CSV files.

Design:
- Column names are normalised (trimmed, lower-cased, spaces -> underscores) and a
  small alias map is applied (e.g. ``qty`` -> ``quantity``).
- Missing required columns is a *fatal* error: nothing is imported.
- Row-level problems are reported with the original CSV line number
  (header = line 1) and the offending rows are excluded; valid rows are kept.
- Warnings do not drop rows (except exact duplicates, which are de-duplicated).
"""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from datetime import date
from typing import BinaryIO, Literal

import numpy as np
import pandas as pd

REQUIRED_COLUMNS = ["date", "product_id", "quantity", "net_sales"]
OPTIONAL_COLUMNS = [
    "transaction_id", "outlet_id", "product_name", "category", "unit_price",
    "discount", "promotion_flag", "stock_on_hand", "timestamp",
]
COLUMN_ALIASES = {
    "qty": "quantity",
    "quantity_sold": "quantity",
    "sales": "net_sales",
    "net_amount": "net_sales",
    "amount": "net_sales",
    "sku": "product_id",
    "item_id": "product_id",
    "item_name": "product_name",
    "product": "product_name",
    "price": "unit_price",
    "promo": "promotion_flag",
    "store_id": "outlet_id",
    "branch_id": "outlet_id",
    "sale_date": "date",
    "transaction_date": "date",
}
DATE_FORMATS = ["%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d"]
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


def normalise_columns(cols: list[str]) -> list[str]:
    out = []
    for c in cols:
        n = str(c).strip().lower().replace(" ", "_").replace("-", "_")
        out.append(COLUMN_ALIASES.get(n, n))
    return out


def _parse_dates(s: pd.Series) -> pd.Series:
    """Parse strings to dates trying several explicit formats (no ambiguous guessing)."""
    s = s.astype("string").str.strip()
    # Accept timestamps like "2024-01-05 13:22:00" by keeping the date part.
    s = s.str.split(" ").str[0].str.split("T").str[0]
    result = pd.Series(pd.NaT, index=s.index, dtype="datetime64[ns]")
    for fmt in DATE_FORMATS:
        missing = result.isna()
        if not missing.any():
            break
        result[missing] = pd.to_datetime(s[missing], format=fmt, errors="coerce")
    return result


def _num(s: pd.Series, errors: str = "coerce") -> pd.Series:
    """Numeric parse that always returns float64 (avoids nullable Int64 surprises)."""
    return pd.to_numeric(s.astype("object"), errors=errors).astype("float64")


def _parse_bool(s: pd.Series) -> pd.Series:
    mapping = {"1": 1, "0": 0, "true": 1, "false": 0, "yes": 1, "no": 0, "y": 1, "n": 0, "": 0}
    norm = s.astype("string").str.strip().str.lower().fillna("")
    norm = norm.str.replace(r"\.0$", "", regex=True)
    return norm.map(mapping)


def read_csv_bytes(content: bytes | BinaryIO) -> pd.DataFrame:
    if not isinstance(content, (bytes, bytearray)):
        content = content.read()
    for enc in ("utf-8-sig", "latin-1"):
        try:
            return pd.read_csv(io.BytesIO(content), dtype=str, keep_default_na=False, encoding=enc)
        except UnicodeDecodeError:
            continue
    raise ValueError("Unable to decode CSV file (expected UTF-8).")


def validate_sales(raw: pd.DataFrame, today: date | None = None) -> ValidationResult:
    """Validate a raw (all-string) sales DataFrame."""
    today = today or date.today()
    df = raw.copy()
    df.columns = normalise_columns(list(df.columns))
    total = len(df)
    issues: list[Issue] = []

    dup_cols = df.columns[df.columns.duplicated()].tolist()
    if dup_cols:
        return ValidationResult(pd.DataFrame(), [Issue("error", f"Duplicate column(s) after normalisation: {dup_cols}")], total, True)

    missing = [c for c in REQUIRED_COLUMNS if c not in df.columns]
    if missing:
        msg = f"Missing required column(s): {', '.join(missing)}. Required: {', '.join(REQUIRED_COLUMNS)}."
        return ValidationResult(pd.DataFrame(), [Issue("error", msg)], total, True)
    if total == 0:
        return ValidationResult(pd.DataFrame(columns=df.columns), [Issue("error", "File contains no data rows.")], 0, True)

    known = set(REQUIRED_COLUMNS) | set(OPTIONAL_COLUMNS)
    unknown = [c for c in df.columns if c not in known]
    if unknown:
        issues.append(Issue("warning", f"Ignoring unrecognised column(s): {', '.join(unknown)}"))
        df = df.drop(columns=unknown)

    df = df.astype("string").apply(lambda c: c.str.strip())
    lines = pd.Series(np.arange(total) + 2, index=df.index)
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
    parsed_date = _parse_dates(df["date"])
    flag(parsed_date.isna(), "date", f"Invalid or missing date (accepted formats: YYYY-MM-DD, DD/MM/YYYY).")
    flag(parsed_date.dt.date > today, "date", "Date is in the future.")

    # --- product_id
    flag(df["product_id"].fillna("").eq(""), "product_id", "Missing product_id.")

    # --- numeric required
    qty = _num(df["quantity"].str.replace(",", ""), errors="coerce")
    sales = _num(df["net_sales"].str.replace(",", "").str.replace("RM", "", case=False), errors="coerce")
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
        up = _num(df["unit_price"].str.replace("RM", "", case=False), errors="coerce")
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
        soh = _num(df["stock_on_hand"], errors="coerce")
        flag(df["stock_on_hand"].ne("") & soh.isna(), "stock_on_hand", "stock_on_hand must be a number.")
        out["stock_on_hand"] = soh
    for col in ("transaction_id", "outlet_id", "product_name", "category", "timestamp"):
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
    return ValidationResult(valid, issues, total, fatal=False, error_count=n_err, warning_count=n_warn)


def validate_sales_csv(content: bytes | BinaryIO, today: date | None = None) -> ValidationResult:
    try:
        raw = read_csv_bytes(content)
    except (ValueError, pd.errors.ParserError, pd.errors.EmptyDataError) as exc:
        return ValidationResult(pd.DataFrame(), [Issue("error", f"Could not read CSV: {exc}")], 0, True)
    return validate_sales(raw, today=today)
