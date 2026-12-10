"""Read a sales export from any POS system and work out which of its columns Predictly needs.

Every POS names its columns differently ("Qty Sold", "Kuantiti", "Net Sales (RM)") and many add a title above the
header or a totals row at the bottom. This module:

- reads the file whatever its separator, skipping title lines above the real header row;
- scores every column against every field Predictly knows, by its name (English and Malay names, then keywords)
  and by its content (dates, numbers, text), and picks the best match for each field;
- marks each match "high" (the name says exactly what it is) or "low" (a keyword or the content suggested it), so the
  app can ask the owner to check the uncertain ones;
- applies a mapping the owner confirmed, and fills in what can be worked out (sales from quantity x price, the item
  code from the item name).

The matching is plain rules on purpose: the same file always gives the same answer, nothing leaves the server, and
the owner checks the result before anything is stored.
"""

from __future__ import annotations

import csv
import difflib
import hashlib
import io
import re
from collections import Counter
from dataclasses import dataclass, field

import pandas as pd

# Fields an owner can map a column to. gross_sales is used for net_sales when a file has no net figure.
FIELDS = [
    "date", "product_id", "product_name", "quantity", "net_sales", "gross_sales", "unit_price", "discount",
    "category", "outlet_id", "transaction_id", "promotion_flag", "stock_on_hand",
]

# Exact names (after normalising: lower case, punctuation to spaces, units such as "(RM)" removed).
NAMES: dict[str, set[str]] = {
    "date": {"date", "sale date", "sales date", "transaction date", "trans date", "txn date", "order date",
             "receipt date", "business date", "bill date", "invoice date", "datetime", "date time", "created at",
             "created", "completed at", "timestamp", "day", "tarikh", "tarikh jualan", "tarikh transaksi"},
    "product_id": {"product id", "product code", "item code", "item id", "item no", "product no", "sku", "sku code",
                   "barcode", "plu", "plu code", "code", "menu code", "article no", "kod", "kod item", "kod produk",
                   "kod barang"},
    "product_name": {"product name", "product", "item name", "item", "items", "menu item", "menu", "menu name",
                     "description", "item description", "product description", "name", "produk", "nama produk",
                     "nama item", "barang", "nama barang", "menu item name"},
    "quantity": {"quantity", "qty", "quantity sold", "qty sold", "sold qty", "sold quantity", "total qty",
                 "total quantity", "units", "units sold", "unit sold", "items sold", "item sold", "count", "sold",
                 "kuantiti", "bilangan", "jumlah unit", "kuantiti dijual", "unit dijual"},
    "net_sales": {"net sales", "net sale", "nett sales", "net amount", "nett amount", "net", "nett", "net revenue",
                  "sales", "total sales", "sales amount", "amount", "total amount", "total", "revenue", "line total",
                  "item total", "jumlah", "jumlah jualan", "jualan", "jualan bersih", "jumlah bersih", "amaun",
                  "amaun bersih", "hasil jualan"},
    "gross_sales": {"gross sales", "gross sale", "gross amount", "gross", "gross revenue", "jualan kasar",
                    "jumlah kasar"},
    "unit_price": {"unit price", "price", "selling price", "item price", "price per unit", "rate", "harga",
                   "harga seunit", "harga unit", "harga jualan"},
    "discount": {"discount", "discount rate", "discount percent", "discount percentage", "disc", "disc rate",
                 "diskaun", "potongan", "peratus diskaun"},
    "category": {"category", "item category", "product category", "category name", "group", "item group",
                 "department", "kategori", "jenis"},
    "outlet_id": {"outlet", "outlet id", "outlet name", "outlet code", "store", "store id", "store name", "branch",
                  "branch id", "branch name", "location", "shop", "cawangan", "kedai"},
    "transaction_id": {"transaction id", "transaction no", "transaction number", "txn id", "receipt", "receipt no",
                       "receipt number", "receipt id", "order id", "order no", "order number", "bill no",
                       "bill number", "invoice no", "invoice number", "no resit", "resit", "no bil"},
    "promotion_flag": {"promo", "promotion", "promotion flag", "on promo", "on promotion", "promo flag", "promosi"},
    "stock_on_hand": {"stock on hand", "stock", "soh", "on hand", "stock level", "stok", "baki stok"},
}

# Single words that point to a field when the full name is not in NAMES ("Qty (pcs) sold today" -> quantity).
KEYWORDS: dict[str, set[str]] = {
    "date": {"date", "tarikh", "datetime", "timestamp"},
    "product_id": {"sku", "barcode", "plu", "code", "kod"},
    "product_name": {"item", "product", "menu", "produk", "barang", "description"},
    "quantity": {"qty", "quantity", "kuantiti", "units", "pcs"},
    "net_sales": {"net", "nett", "sales", "revenue", "amount", "jualan", "amaun", "bersih"},
    "gross_sales": {"gross", "kasar"},
    "unit_price": {"price", "harga"},
    "discount": {"discount", "disc", "diskaun", "potongan"},
    "category": {"category", "kategori", "department"},
    "outlet_id": {"outlet", "store", "branch", "cawangan", "kedai"},
    "transaction_id": {"receipt", "resit", "invoice", "transaction", "txn", "bill"},
    "promotion_flag": {"promo", "promotion", "promosi"},
    "stock_on_hand": {"stock", "stok"},
}

# What a column's values must look like for each field.
KIND = {
    "date": "date", "quantity": "number", "net_sales": "number", "gross_sales": "number", "unit_price": "number",
    "discount": "number", "stock_on_hand": "number", "product_name": "text", "category": "text",
    "promotion_flag": "flag", "product_id": "any", "outlet_id": "any", "transaction_id": "any",
}

UNIT_WORDS = {"rm", "myr", "sen", "pcs", "unit price rm", "utc"}
TOTAL_ROW = re.compile(r"^(grand\s*)?(sub\s*)?totals?:?$|^jumlah(\s+(besar|keseluruhan))?:?$", re.I)
HIGH, LOW = "high", "low"


@dataclass(frozen=True)
class Schema:
    """What a kind of file holds: its fields (in priority order), their names, keywords and value types, and which
    fields may be found from their content alone when no column name fits."""
    fields: list[str]
    names: dict[str, set[str]]
    keywords: dict[str, set[str]]
    kind: dict[str, str]
    by_content: tuple[str, ...] = ("date",)


SALES = Schema(FIELDS, NAMES, KEYWORDS, KIND)
MAX_HEADER_SEARCH = 20


def normalise_name(name: str) -> str:
    """'Net Sales (RM)' -> 'net sales'; 'QTY_SOLD' -> 'qty sold'."""
    words = re.sub(r"[^0-9a-z]+", " ", str(name).lower()).split()
    return " ".join(w for w in words if w not in UNIT_WORDS)


# ------------------------------------------------------------------------------------------------ reading the file
@dataclass
class RawTable:
    frame: pd.DataFrame           # all values as strings, columns = the file's own headers (made unique)
    lines: list[int]              # file line number of each row, for error messages
    skipped_title_lines: int = 0


def _decode(content: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return content.decode(enc)
        except UnicodeDecodeError:
            continue
    raise ValueError("Unable to decode CSV file (expected UTF-8).")


def _delimiter(text: str) -> str:
    sample = "\n".join(text.splitlines()[:50])
    try:
        return csv.Sniffer().sniff(sample, delimiters=",;\t|").delimiter
    except csv.Error:
        return ","


def _is_number(v: str) -> bool:
    return parse_number(v) is not None


def _looks_like_header(cells: list[str], width: int) -> bool:
    filled = [c for c in cells if c.strip()]
    if len(filled) < max(2, int(0.8 * width)):
        return False
    texty = [c for c in filled if not _is_number(c) and not looks_like_date(c)]
    return len(texty) >= 0.5 * len(filled)


def read_table(content: bytes) -> RawTable:
    """Read CSV bytes into strings, finding the real header row below any report title lines."""
    text = _decode(content)
    reader = csv.reader(io.StringIO(text), delimiter=_delimiter(text))
    rows: list[tuple[int, list[str]]] = []
    for row in reader:
        rows.append((reader.line_num, [c.strip() for c in row]))
    rows = [(n, r) for n, r in rows if any(r)]
    if not rows:
        raise ValueError("No columns to parse from file")

    widths = Counter(sum(1 for c in r if c) for _, r in rows[: MAX_HEADER_SEARCH + 30])
    width = max(w for w, n in widths.items() if n == max(widths.values()))
    start = next((i for i, (_, r) in enumerate(rows[:MAX_HEADER_SEARCH]) if _looks_like_header(r, width)), 0)

    header_line, header = rows[start]
    # Trailing empty header cells come from trailing separators; keep only named columns (and any with data).
    names: list[str] = []
    seen: Counter[str] = Counter()
    for i, h in enumerate(header):
        h = h or f"Column {i + 1}"
        seen[h] += 1
        names.append(h if seen[h] == 1 else f"{h} ({seen[h]})")
    body = rows[start + 1:]
    data = [(r + [""] * len(names))[: len(names)] for _, r in body]
    frame = pd.DataFrame(data, columns=names, dtype="string").fillna("")
    frame = frame.astype(str)
    return RawTable(frame, [n for n, _ in body], skipped_title_lines=start)


# --------------------------------------------------------------------------------------------------- value parsing
_MONEY = re.compile(r"(?i)\b(rm|myr)\b|rm(?=\d)|[\s,]")
_TIME = re.compile(r"(?i)[ T,]+\d{1,2}[:.]\d{2}([:.]\d{2})?(\.\d+)?\s*([ap]\.?m\.?)?\s*([+-]\d{2}:?\d{2}|z)?$")


def parse_number(v: str) -> float | None:
    """'RM 1,234.50' -> 1234.5; '(5.00)' -> -5.0; '' or text -> None."""
    s = str(v).strip()
    if not s:
        return None
    neg = s.startswith("(") and s.endswith(")")
    s = _MONEY.sub("", s.strip("()"))
    if s.endswith("%"):
        s = s[:-1]
    try:
        x = float(s)
    except ValueError:
        return None
    return -x if neg else x


_STARS = re.compile(r"^[★☆✩✭⭐\s]+$")
_RATING = re.compile(r"(?i)^\s*(\d+(?:[.,]\d+)?)\s*(?:/\s*(\d+)|(?:out\s+of|daripada)\s*(\d+)|stars?|bintang)?\s*$")


def parse_rating(v: str) -> float | None:
    """A star rating on a 1-5 scale: '4', '4.5', '4/5', '8/10', '4 stars', '★★★★☆'. None if it is not one."""
    s = str(v).strip()
    if not s:
        return None
    if _STARS.match(s):
        n = s.count("★") + s.count("⭐") + s.count("✭")
        return float(n) if 1 <= n <= 5 else None
    m = _RATING.match(s)
    if not m:
        return None
    x = float(m.group(1).replace(",", "."))
    scale = m.group(2) or m.group(3)
    if scale:
        x = x * 5 / float(scale) if float(scale) > 0 else -1
    return x if 1 <= x <= 5 else None


def clean_number_series(s: pd.Series) -> pd.Series:
    """Strings with RM, commas and brackets -> float64 (NaN where it is not a number)."""
    return s.map(parse_number).astype("float64")


DAY_FIRST = ["%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d", "%d.%m.%Y", "%d/%m/%y", "%d-%m-%y"]
MONTH_FIRST = ["%Y-%m-%d", "%m/%d/%Y", "%m-%d-%Y", "%Y/%m/%d", "%m/%d/%y"]
NAMED_MONTH = ["%d %b %Y", "%d %B %Y", "%d-%b-%Y", "%d-%B-%Y", "%d-%b-%y", "%d %b %y", "%b %d %Y", "%B %d %Y",
               "%a %d %b %Y", "%A %d %B %Y"]
_NUMERIC_DATE = re.compile(r"^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$")


MALAY_MONTHS = {
    "januari": "Jan", "februari": "Feb", "mac": "Mar", "april": "Apr", "mei": "May", "jun": "Jun", "julai": "Jul",
    "ogos": "Aug", "ogo": "Aug", "ogs": "Aug", "september": "Sep", "oktober": "Oct", "okt": "Oct",
    "november": "Nov", "disember": "Dec", "dis": "Dec",
}
_MALAY_MONTH = re.compile(r"(?i)\b(" + "|".join(sorted(MALAY_MONTHS, key=len, reverse=True)) + r")\b")


def strip_time(s: pd.Series) -> pd.Series:
    """'10 Dec 2026, 2:30 PM' -> '10 Dec 2026'; '2026-12-10T14:30:00' -> '2026-12-10'; '5 Ogos 2026' -> '5 Aug 2026'."""
    s = s.astype("string").str.strip()
    s = s.str.replace(_TIME, "", regex=True)
    s = s.str.replace(_MALAY_MONTH, lambda m: MALAY_MONTHS[m.group(1).lower()], regex=True)
    return s.str.replace(",", " ", regex=False).str.replace(r"\s+", " ", regex=True).str.strip()


def month_first(s: pd.Series) -> bool:
    """True only when the data proves the US order (a middle part above 12 and no first part above 12)."""
    parts = strip_time(s).str.extract(_NUMERIC_DATE).dropna().astype(int)
    if parts.empty:
        return False
    return bool((parts[1] > 12).any() and not (parts[0] > 12).any())


def parse_dates(s: pd.Series) -> pd.Series:
    """Parse strings to dates with explicit formats (no guessing), day-first unless the data proves month-first."""
    s = strip_time(s)
    formats = (MONTH_FIRST if month_first(s) else DAY_FIRST) + NAMED_MONTH
    result = pd.Series(pd.NaT, index=s.index, dtype="datetime64[ns]")
    for fmt in formats:
        missing = result.isna()
        if not missing.any():
            break
        result[missing] = pd.to_datetime(s[missing], format=fmt, errors="coerce")
    return result


def looks_like_date(v: str) -> bool:
    return bool(parse_dates(pd.Series([v])).notna().iloc[0])


# ------------------------------------------------------------------------------------------------------- detection
@dataclass
class Match:
    field: str
    column: str
    confidence: str     # "high" or "low"
    score: float


@dataclass
class Mapping:
    columns: dict[str, str] = field(default_factory=dict)        # field -> the file's column
    confidence: dict[str, str] = field(default_factory=dict)     # field -> high / low
    source: str = "detected"                                     # detected, saved or owner

    def to_dict(self, headers: list[str]) -> dict:
        used = set(self.columns.values())
        return {
            "fields": dict(self.columns),
            "confidence": dict(self.confidence),
            "source": self.source,
            "headers": headers,
            "unused": [h for h in headers if h not in used],
        }


def _sample(s: pd.Series, n: int = 200) -> list[str]:
    vals = [v for v in s.tolist() if str(v).strip()]
    return vals[:n]


def _content_ok(field_name: str, values: list[str], header: str, strict: bool = True,
                schema: Schema = SALES) -> bool:
    """Do the values fit the field? An exact column name only needs most values to fit (bad rows are reported
    one by one later); a keyword or content guess needs nearly all of them to."""
    if not values:
        return not strict
    need = 0.8 if strict else 0.5
    kind = schema.kind[field_name]
    if kind == "any":
        return True
    if kind == "date":
        parsed = parse_dates(pd.Series(values))
        return parsed.notna().mean() >= need
    nums = [parse_number(v) for v in values]
    share_num = sum(x is not None for x in nums) / len(values)
    if kind == "text":
        return share_num <= 0.5
    if kind == "longtext":
        # Written comments: words, not numbers or dates, and longer than a label or a name.
        if share_num > 0.2:
            return False
        avg = sum(len(str(v)) for v in values) / len(values)
        spaced = sum(" " in str(v).strip() for v in values) / len(values)
        return avg >= (8 if not strict else 15) and spaced >= (0.3 if not strict else 0.5)
    if kind == "rating":
        ok = [parse_rating(v) is not None or (parse_number(v) is not None and 0 <= parse_number(v) <= 10)
              for v in values]
        return sum(ok) / len(values) >= need
    if kind == "flag":
        ok = {"1", "0", "true", "false", "yes", "no", "y", "n"}
        return sum(str(v).strip().lower() in ok for v in values) / len(values) >= need
    if share_num < need:
        return False
    if field_name == "discount":
        return _discount_is_rate(values, header)
    return True


def _discount_is_rate(values: list[str], header: str) -> bool:
    """Predictly stores discount as a rate (0.15 or 15%). POS files often give it in RM instead: leave those out."""
    h = header.lower()
    if any(w in h for w in ("%", "rate", "percent", "peratus")):
        return True
    if re.search(r"\brm\b|\bmyr\b|amount|amaun|value", h):
        return False
    if any("%" in v for v in values):
        return True
    nums = [x for x in (parse_number(v) for v in values) if x is not None]
    if not nums or min(nums) < 0:       # discounts shown as negative amounts are money off, not a rate
        return False
    if max(nums) <= 1:
        return True
    return all(x == int(x) for x in nums) and max(nums) <= 100 and not any("." in v for v in values)


def _name_score(field_name: str, header: str, schema: Schema = SALES) -> tuple[float, str]:
    n = normalise_name(header)
    if not n:
        return 0.0, LOW
    if n == field_name.replace("_", " "):
        return 1.05, HIGH           # Predictly's own column name beats a synonym ("date" over "timestamp")
    if n in schema.names[field_name]:
        return 1.0, HIGH
    words = set(n.split())
    hits = words & schema.keywords[field_name]
    if hits:
        # More of the header explained by this field's words = a better match ("Net Sales" beats "Sales Qty").
        return 0.7 + 0.1 * len(hits) / len(words), LOW
    best = max(difflib.SequenceMatcher(None, n, name).ratio() for name in schema.names[field_name])
    if best >= 0.85:
        return 0.6, LOW
    return 0.0, LOW


def detect_mapping(frame: pd.DataFrame, schema: Schema = SALES) -> Mapping:
    """Best column for each field: by name first, then (for the schema's by_content fields) by content."""
    candidates: list[Match] = []
    samples = {c: _sample(frame[c]) for c in frame.columns}
    for f in schema.fields:
        for c in frame.columns:
            score, conf = _name_score(f, c, schema)
            if score and _content_ok(f, samples[c], c, strict=conf != HIGH, schema=schema):
                candidates.append(Match(f, c, conf, score))

    mapping = Mapping()
    used: set[str] = set()
    for m in sorted(candidates, key=lambda m: (-m.score, schema.fields.index(m.field))):
        if m.field in mapping.columns or m.column in used:
            continue
        mapping.columns[m.field] = m.column
        mapping.confidence[m.field] = m.confidence
        used.add(m.column)

    for f in schema.by_content:
        if f in mapping.columns:
            continue
        for c in frame.columns:
            if c not in used and _content_ok(f, samples[c], c, schema=schema):
                mapping.columns[f] = c
                mapping.confidence[f] = LOW
                used.add(c)
                break
    return mapping


def signature(headers: list[str], kind: str = "sales") -> str:
    """Identifies a file layout (the same POS export), whatever order or case its columns are in. Sales and review
    files are kept apart by ``kind``."""
    key = "|".join(sorted(normalise_name(h) or h.lower() for h in headers))
    if kind != "sales":
        key = f"{kind}:{key}"
    return hashlib.sha1(key.encode()).hexdigest()


def missing_required(fields: dict[str, str]) -> list[str]:
    """Required fields the mapping cannot supply, in the names the validator reports."""
    out = []
    if "date" not in fields:
        out.append("date")
    if "product_id" not in fields and "product_name" not in fields:
        out.append("product_id")
    if "quantity" not in fields:
        out.append("quantity")
    if "net_sales" not in fields and "gross_sales" not in fields and "unit_price" not in fields:
        out.append("net_sales")
    return out


@dataclass
class Applied:
    frame: pd.DataFrame                       # columns renamed to Predictly's fields
    notes: list[str] = field(default_factory=list)
    totals_rows: list[int] = field(default_factory=list)   # row positions that were "Total" lines


def apply_mapping(raw: pd.DataFrame, fields: dict[str, str]) -> Applied:
    """Rename the mapped columns, drop the rest, and fill in fields that can be worked out."""
    notes: list[str] = []
    # A "Total" line at the end of a report is not a sale.
    is_total = raw.apply(lambda col: col.astype(str).str.strip().str.match(TOTAL_ROW)).any(axis=1)
    totals = [int(i) for i in raw.index[is_total]]

    out = pd.DataFrame(index=raw.index)
    for f, col in fields.items():
        out[f] = raw[col].astype(str)

    if "product_id" not in out and "product_name" in out:
        out["product_id"] = out["product_name"]
        notes.append("No item code column: items are identified by their name.")
    if "net_sales" not in out:
        if "gross_sales" in out:
            out["net_sales"] = out["gross_sales"]
            notes.append("No net sales column: using gross sales (before discounts).")
        elif "unit_price" in out and "quantity" in out:
            q = clean_number_series(out["quantity"])
            p = clean_number_series(out["unit_price"])
            out["net_sales"] = (q * p).round(2).map(lambda x: "" if pd.isna(x) else f"{x:.2f}")
            notes.append("No sales amount column: sales worked out as quantity x unit price.")
    out = out.drop(columns=[c for c in ("gross_sales",) if c in out])
    return Applied(out, notes, totals)
