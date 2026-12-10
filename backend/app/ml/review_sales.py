"""Link what customers say to what the business sells.

Menu items in reviews
    Product names from the sales data are looked for in review text ("Nasi Lemak Ayam" also matches "nasi lemak" when
    no other product starts the same way; when several do, they are grouped under the shared words). How the customer
    feels about an item is read from the clause naming it with the opinion words of app/ml/aspects.py, or, when that
    clause has none, from the review as a whole. Each item is shown with its sales: the last 28 days against the 28
    before, and its rank among all products.

Review mood and sales, week by week
    For each week (Monday to Sunday) with reviews: the average review polarity, the share of unhappy reviews, and the
    sales of that week and the next compared with the usual level (the average of the 4 weeks before). Sales follow
    trends and seasons, so comparing with the usual level keeps those out of the comparison.
    Reported: the Spearman rank correlation between a week's mood and the sales the week after, and how sales after
    weeks with many complaints compare with sales after other weeks. A correlation is not a cause: busy weeks can bring
    both more complaints and more sales. Nothing is concluded from fewer than MIN_WEEKS weeks.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
import pandas as pd
from scipy.stats import spearmanr

from app.ml import aspects as asp
from app.ml import sentiment as sm

MIN_WEEKS = 8
MIN_NAME = 3
WINDOW_DAYS = 28
COMPLAINT_SHARE = 0.3        # a week where at least this share of reviews is unhappy counts as a complaint week
# Words at the end of a product name that say which version it is, not what it is.
_VARIANT = {"ais", "ice", "iced", "panas", "hot", "sejuk", "cold", "kecil", "besar", "small", "medium", "large",
            "regular", "biasa", "special", "istimewa", "set", "combo", "ayam", "daging", "telur", "single", "double",
            "l", "m", "s", "xl", "pcs", "pc", "ori", "original", "bungkus", "takeaway"}
_CLEAN = re.compile(r"\(.*?\)|\[.*?\]|[^\w\s']")


def _norm(name: str) -> str:
    return " ".join(_CLEAN.sub(" ", name.lower()).split())


@dataclass
class MenuMatcher:
    """Review phrase -> the products it stands for."""
    phrases: dict[str, list[str]]           # phrase -> product ids
    display: dict[str, str]                 # phrase -> name to show
    _re: re.Pattern | None

    @classmethod
    def build(cls, products: pd.DataFrame) -> MenuMatcher:
        """``products``: product_id, product_name (one row per product)."""
        full: dict[str, list[str]] = {}
        shown: dict[str, str] = {}
        for pid, name in zip(products["product_id"], products["product_name"]):
            if not isinstance(name, str):
                continue
            n = _norm(name)
            if len(n) >= MIN_NAME:
                full.setdefault(n, []).append(str(pid))
                shown.setdefault(n, name.strip())
        phrases = dict(full)
        display = dict(shown)
        # Shorter forms: drop version words at either end ("teh tarik ais", "iced milo" -> "teh tarik", "milo"),
        # and group products that share their first two words ("nasi lemak ayam", "nasi lemak biasa" -> "nasi lemak").
        short: dict[str, set[str]] = {}
        firsts: dict[str, set[str]] = {}
        for n, ids in full.items():
            words = n.split()
            while len(words) > 1 and words[-1] in _VARIANT:
                words = words[:-1]
            while len(words) > 1 and words[0] in _VARIANT:
                words = words[1:]
            if words != n.split():
                short.setdefault(" ".join(words), set()).update(ids)
            if len(n.split()) >= 3:
                firsts.setdefault(" ".join(n.split()[:2]), set()).update(ids)
        for s2, ids in firsts.items():
            if len(ids) >= 2 or s2.split()[0] not in _VARIANT:     # not "iced lemon" from "Iced Lemon Tea"
                short.setdefault(s2, set()).update(ids)
        for s2, ids in short.items():
            if len(s2) >= 4:      # "teh tarik" also stands for "Teh Tarik Ais"
                phrases[s2] = sorted(ids | set(phrases.get(s2, [])))
        # Phrases for the same products are one item, shown by the product's own name (or the shared words).
        by_ids: dict[tuple, str] = {}
        for ph, ids in phrases.items():
            key = tuple(sorted(ids))
            if key not in by_ids or (ph in shown and by_ids[key] not in shown):
                by_ids[key] = ph
        for ph, ids in phrases.items():
            main = by_ids[tuple(sorted(ids))]
            display[ph] = shown.get(main) or main.title()
        if not phrases:
            return cls({}, {}, None)
        alt = "|".join(re.escape(p).replace(r"\ ", r"\s+") for p in sorted(phrases, key=len, reverse=True))
        return cls(phrases, display, re.compile(rf"(?<![\w])({alt})(?![\w])"))

    def find(self, text: str) -> list[tuple[str, str]]:
        """(phrase, clause) for each item named in the text; the longest name wins ("nasi lemak ayam" over
        "nasi lemak")."""
        if self._re is None or not text:
            return []
        out, seen = [], set()
        for clause in asp.clauses(text):
            for variant in (clause.lower(), sm.expand_slang(clause).lower()):
                for m in self._re.finditer(variant):
                    phrase = " ".join(m.group(1).split())
                    if phrase not in seen:
                        seen.add(phrase)
                        out.append((phrase, clause))
        return out


def menu_mentions(reviews: pd.DataFrame, sales: pd.DataFrame, today: date | None = None) -> list[dict]:
    """``reviews``: id, review_date, text, polarity (overall, may be NaN). ``sales``: date, product_id, product_name,
    net_sales. Items named in reviews, most mentioned first, with how customers feel and how they sell."""
    if sales.empty or "product_name" not in sales or reviews.empty:
        return []
    products = sales.groupby("product_id", as_index=False)["product_name"].first()
    matcher = MenuMatcher.build(products)
    hits: dict[str, list[dict]] = {}
    for r in reviews.itertuples():
        for phrase, clause in matcher.find(r.text if isinstance(r.text, str) else ""):
            # The item's own name says nothing about it: "burnt" in "Burnt Cheesecake" is not a complaint.
            unnamed = re.sub(r"(?<![\w])" + r"\s+".join(map(re.escape, phrase.split())) + r"(?![\w])", " ", clause,
                             flags=re.IGNORECASE)
            lex = asp.opinion_score(unnamed)
            pol = lex if lex is not None else (None if pd.isna(r.polarity) else float(r.polarity))
            hits.setdefault(phrase, []).append({"polarity": pol, "snippet": clause[:asp.MAX_SNIPPET]})
    if not hits:
        return []

    end = pd.Timestamp(today or sales["date"].max())
    day = pd.to_datetime(sales["date"])
    recent = sales[day > end - pd.Timedelta(days=WINDOW_DAYS)].groupby("product_id")["net_sales"].sum()
    before = sales[(day <= end - pd.Timedelta(days=WINDOW_DAYS)) &
                   (day > end - pd.Timedelta(days=2 * WINDOW_DAYS))].groupby("product_id")["net_sales"].sum()
    rank = sales.groupby("product_id")["net_sales"].sum().rank(ascending=False, method="min")

    out = []
    for phrase, hs in hits.items():
        ids = matcher.phrases[phrase]
        pols = [h["polarity"] for h in hs if h["polarity"] is not None]
        labels = [sm.label_for(p) for p in pols]
        now, prev = float(recent.reindex(ids).fillna(0).sum()), float(before.reindex(ids).fillna(0).sum())
        best = max((h for h in hs if h["polarity"] is not None), key=lambda h: h["polarity"], default=None)
        worst = min((h for h in hs if h["polarity"] is not None), key=lambda h: h["polarity"], default=None)
        out.append({
            "item": matcher.display[phrase], "products": len(ids), "mentions": len(hs),
            "positive": labels.count("positive"), "neutral": labels.count("neutral"),
            "negative": labels.count("negative"),
            "avg_polarity": round(float(np.mean(pols)), 3) if pols else None,
            "sales_28d": round(now, 2), "sales_change": round((now - prev) / prev * 100, 1) if prev > 0 else None,
            "rank": int(rank.reindex(ids).min()) if not rank.reindex(ids).isna().all() else None,
            "products_total": int(len(rank)),
            "example_good": best["snippet"] if best and best["polarity"] >= sm.NEUTRAL_BAND else None,
            "example_bad": worst["snippet"] if worst and worst["polarity"] <= -sm.NEUTRAL_BAND else None,
        })
    return sorted(out, key=lambda x: (-x["mentions"], x["item"]))


def _monday(d) -> date:
    d = pd.Timestamp(d).date()
    return d - timedelta(days=d.weekday())


def weekly_link(reviews: pd.DataFrame, sales: pd.DataFrame) -> dict:
    """``reviews``: review_date, polarity, label. ``sales``: date, net_sales.
    Weekly mood against sales compared with the usual level; see the module docstring."""
    empty = {"weeks": [], "link": None, "weeks_compared": 0, "min_weeks": MIN_WEEKS}
    rv = reviews.dropna(subset=["polarity"])
    if rv.empty or sales.empty:
        return empty
    s = sales.assign(week=[_monday(d) for d in sales["date"]]).groupby("week")["net_sales"].sum()
    # Only whole weeks: a week the sales data starts or ends in the middle of would look like a drop in sales.
    first, last = pd.Timestamp(sales["date"].min()).date(), pd.Timestamp(sales["date"].max()).date()
    s = s[[first <= wk and wk + timedelta(days=6) <= last for wk in s.index]]
    if s.empty:
        return empty
    s = s.reindex(pd.date_range(min(s.index), max(s.index), freq="7D").date, fill_value=0.0)
    usual = s.shift(1).rolling(4, min_periods=4).mean()
    vs_usual = (s / usual - 1).where(usual > 0)

    rv = rv.assign(week=[_monday(d) for d in rv["review_date"]])
    w = rv.groupby("week").agg(reviews=("polarity", "size"), avg_polarity=("polarity", "mean"),
                               negative=("label", lambda x: int((x == "negative").sum())))
    w["negative_share"] = w["negative"] / w["reviews"]
    w["sales"] = s.reindex(w.index)
    w["sales_vs_usual"] = vs_usual.reindex(w.index)
    nxt = [wk + timedelta(days=7) for wk in w.index]
    w["next_sales_vs_usual"] = vs_usual.reindex(nxt).to_numpy()
    weeks = [{"week": wk.isoformat(), "reviews": int(r.reviews), "avg_polarity": round(float(r.avg_polarity), 3),
              "negative": int(r.negative), "sales": None if pd.isna(r.sales) else round(float(r.sales), 2),
              "sales_vs_usual": None if pd.isna(r.sales_vs_usual) else round(float(r.sales_vs_usual) * 100, 1)}
             for wk, r in w.iterrows()]

    both = w.dropna(subset=["next_sales_vs_usual"])
    result = {"weeks": weeks[-26:], "link": None, "weeks_compared": int(len(both)), "min_weeks": MIN_WEEKS}
    if len(both) < MIN_WEEKS or both["avg_polarity"].nunique() < 2 or both["next_sales_vs_usual"].nunique() < 2:
        return result
    r, p = spearmanr(both["avg_polarity"], both["next_sales_vs_usual"])
    complaint = both["negative_share"] >= COMPLAINT_SHARE
    after_bad = both.loc[complaint, "next_sales_vs_usual"]
    after_ok = both.loc[~complaint, "next_sales_vs_usual"]
    strength = abs(r)
    result["link"] = {
        "r": round(float(r), 3), "p_value": round(float(p), 4),
        "strength": "none" if strength < 0.2 else "weak" if strength < 0.4 else "moderate" if strength < 0.6
                    else "strong",
        "direction": "together" if r > 0 else "opposite",
        "complaint_weeks": int(complaint.sum()),
        "after_complaints": round(float(after_bad.mean()) * 100, 1) if len(after_bad) else None,
        "after_others": round(float(after_ok.mean()) * 100, 1) if len(after_ok) else None,
    }
    return result
