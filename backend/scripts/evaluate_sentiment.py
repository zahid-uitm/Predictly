"""How well does the sentiment model read Malaysian reviews? Measure it on reviews labelled by hand.

Input: a CSV with a ``text`` column, a ``label`` column (positive / neutral / negative, as a person reads the review)
and, optionally, a ``rating`` column (1-5 stars). Label the reviews yourself, without looking at the model's answer.

Every method is scored on the same reviews:
    text, no slang   the model on the review as written
    text             the model after slang expansion ("x sedap" -> "tak sedap")
    stars            the star rating alone (only reviews with stars)
    blend            text and stars together (what the app uses)
    majority         always the most common label: any useful method must beat this

Reported: accuracy, macro F1 (each label counts the same, so a rare "negative" matters) and a confusion matrix.
The reviews it gets wrong are written next to the report, to see where the model struggles.

Aspects (optional): an ``aspects`` column listing what each review talks about and how it feels, for example
``food:positive; service:negative`` (empty when it is about nothing in particular). Aspect names: food, drinks,
service, waiting, price, portion, cleanliness, place. Reported:
    finding      precision (aspects found that are right), recall (aspects mentioned that are found), F1,
                 overall and per aspect
    feeling      accuracy of the feeling on aspects found correctly, with the opinion words and the model
                 together (what the app uses) and with the model alone

Usage (from backend/):
    .venv\\Scripts\\python -m scripts.evaluate_sentiment path\\to\\labelled.csv
    .venv\\Scripts\\python -m scripts.evaluate_sentiment scripts\\sentiment_examples.csv    # tiny made-up sample,
                                                    # only to see the script run: not a result to report
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime
from pathlib import Path

import pandas as pd
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score

from app.ml import aspects as asp
from app.ml import sentiment as sm

ROOT = Path(__file__).resolve().parents[1]
LABELS = list(sm.LABELS)


def _table(df: pd.DataFrame, index: bool = False) -> str:
    """A Markdown table (pandas' own needs the tabulate package)."""
    d = df.reset_index() if index else df
    fmt = lambda v: "" if v is None or (isinstance(v, float) and pd.isna(v)) else f"{v:.3f}" if isinstance(v, float) else str(v)
    head = [str(c) if c != "index" else "" for c in d.columns]
    return "\n".join(["| " + " | ".join(head) + " |", "|" + "---|" * len(head)]
                     + ["| " + " | ".join(fmt(v) for v in row) + " |" for row in d.itertuples(index=False)])


def _labels(results) -> list[str | None]:
    return [r.label if r else None for r in results]


def evaluate(df: pd.DataFrame, model: sm.TextModel) -> tuple[pd.DataFrame, dict, pd.DataFrame]:
    texts = [t if isinstance(t, str) and t.strip() else None for t in df["text"]]
    ratings = [float(r) if pd.notna(r) else None for r in df.get("rating", pd.Series([None] * len(df)))]
    gold = df["label"].str.strip().str.lower().tolist()
    bad = sorted(set(gold) - set(LABELS))
    if bad:
        sys.exit(f"Unknown labels {bad}: use {', '.join(LABELS)}.")

    preds = {
        "text, no slang": _labels(sm.analyse(texts, ratings, model, method="text", slang=False)),
        "text": _labels(sm.analyse(texts, ratings, model, method="text")),
        "stars": _labels(sm.analyse(texts, ratings, None, method="stars")),
        "blend": _labels(sm.analyse(texts, ratings, model, method="blend")),
        "majority": [max(LABELS, key=gold.count)] * len(gold),
    }
    rows, confusions = [], {}
    for name, p in preds.items():
        keep = [i for i, x in enumerate(p) if x is not None]
        y, yhat = [gold[i] for i in keep], [p[i] for i in keep]
        rows.append({"method": name, "reviews": len(keep), "accuracy": accuracy_score(y, yhat) if y else None,
                     "macro_f1": f1_score(y, yhat, labels=LABELS, average="macro", zero_division=0) if y else None})
        confusions[name] = pd.DataFrame(confusion_matrix(y, yhat, labels=LABELS) if y else 0,
                                        index=[f"is {x}" for x in LABELS], columns=[f"read {x}" for x in LABELS])
    wrong = df.assign(model=preds["blend"]).loc[lambda d: d["model"] != d["label"].str.strip().str.lower()]
    return pd.DataFrame(rows), confusions, wrong


def parse_aspects(cell) -> dict[str, str]:
    """'food:positive; service:negative' -> {'food': 'positive', 'service': 'negative'}"""
    out = {}
    for part in str(cell if pd.notna(cell) else "").replace(",", ";").split(";"):
        if not part.strip():
            continue
        name, _, label = part.partition(":")
        name, label = name.strip().lower(), label.strip().lower()
        if name not in asp.ASPECTS or label not in LABELS:
            sys.exit(f"Can't read aspect '{part.strip()}': use name:label with names {', '.join(asp.ASPECTS)}.")
        out[name] = label
    return out


def evaluate_aspects(df: pd.DataFrame, model: sm.TextModel) -> tuple[pd.DataFrame, pd.DataFrame]:
    texts = [t if isinstance(t, str) and t.strip() else None for t in df["text"]]
    ratings = [float(r) if pd.notna(r) else None for r in df.get("rating", pd.Series([None] * len(df)))]
    gold = [parse_aspects(c) for c in df["aspects"]]
    found = {"opinion words + model": asp.analyse_aspects(texts, ratings, model),
             "model alone": asp.analyse_aspects(texts, ratings, model, lexicon=False)}
    pred = [{h.aspect: h.label for h in hits} for hits in found["opinion words + model"]]

    def prf(name: str | None) -> dict:
        keep = (lambda a: a == name) if name else (lambda a: True)
        tp = sum(1 for g, p in zip(gold, pred) for a in p if a in g and keep(a))
        fp = sum(1 for g, p in zip(gold, pred) for a in p if a not in g and keep(a))
        fn = sum(1 for g, p in zip(gold, pred) for a in g if a not in p and keep(a))
        pr, rc = (tp / (tp + fp) if tp + fp else None), (tp / (tp + fn) if tp + fn else None)
        f1 = 2 * pr * rc / (pr + rc) if pr and rc else None
        return {"aspect": name or "all", "mentioned": tp + fn, "found": tp + fp, "precision": pr, "recall": rc,
                "f1": f1}

    finding = pd.DataFrame([prf(None)] + [prf(a) for a in asp.ASPECTS if any(a in g for g in gold)])
    rows = []
    for method, hits in found.items():
        pairs = [(g[h.aspect], h.label) for g, hs in zip(gold, hits) for h in hs if h.aspect in g]
        y, yhat = [a for a, _ in pairs], [b for _, b in pairs]
        rows.append({"method": method, "aspects": len(pairs), "accuracy": accuracy_score(y, yhat) if y else None,
                     "macro_f1": f1_score(y, yhat, labels=LABELS, average="macro", zero_division=0) if y else None})
    return finding, pd.DataFrame(rows)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("csv", type=Path)
    ap.add_argument("--out", type=Path, default=ROOT / "reports" / "sentiment.md")
    args = ap.parse_args()

    df = pd.read_csv(args.csv)
    missing = {"text", "label"} - set(df.columns)
    if missing:
        sys.exit(f"{args.csv} needs the columns: {', '.join(sorted(missing))}")
    scores, confusions, wrong = evaluate(df, sm.get_model())

    counts = df["label"].str.strip().str.lower().value_counts()
    lines = [
        "# Sentiment model evaluation", "",
        f"- File: `{args.csv.name}`, {len(df)} reviews ({', '.join(f'{counts.get(x, 0)} {x}' for x in LABELS)})",
        f"- Model: `{sm.MODEL_REPO}` at `{sm.MODEL_REVISION[:7]}` (quantised ONNX), slang list v{sm.SLANG_VERSION}",
        f"- Run: {datetime.now():%Y-%m-%d %H:%M}", "",
        _table(scores), "",
        "## Confusion matrix (blend)", "", _table(confusions["blend"], index=True), "",
        "## Confusion matrix (text)", "", _table(confusions["text"], index=True), "",
        f"Reviews the app reads differently from the label: {len(wrong)} "
        f"(in `{args.out.with_suffix('.wrong.csv').name}`).",
    ]
    if "aspects" in df.columns:
        finding, feeling = evaluate_aspects(df, sm.get_model())
        lines += ["", f"## Aspects (word lists v{asp.VERSION})", "", "### Finding them", "", _table(finding), "",
                  "### Feeling about each aspect found", "", _table(feeling)]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    wrong.to_csv(args.out.with_suffix(".wrong.csv"), index=False)
    print("\n".join(lines))


if __name__ == "__main__":
    main()
