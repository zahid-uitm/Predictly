"""Sentiment of customer reviews: positive, neutral or negative, with a polarity from -1 (very negative) to +1.

Text model
    A multilingual DistilBERT sentiment classifier (``lxyuan/distilbert-base-multilingual-cased-sentiments-student``,
    Apache-2.0), run on CPU with onnxruntime from its quantised ONNX export (``Xenova/...``, 136 MB). It is
    downloaded once into ``<data_dir>/models`` on first use and pinned to one revision, so results are reproducible.
    Malay is not one of its training languages: how well it works on Malaysian reviews is measured with
    ``scripts/evaluate_sentiment.py`` on reviews labelled by hand.

Slang expansion
    Malaysian reviews use short forms the model has never seen ("x sedap" = not tasty, "lmbt" = slow). They are
    expanded to standard words first. The evaluation script reports results with and without this step.

Methods
    text   the model's reading of the written review
    stars  the star rating alone (4-5 positive, 3 neutral, 1-2 negative)
    blend  the average of the two polarities, when a review has both (the default)
"""

from __future__ import annotations

import json
import re
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np

from app.core.config import get_settings

MODEL_REPO = "Xenova/distilbert-base-multilingual-cased-sentiments-student"
MODEL_REVISION = "9d9ac661fd7b0b48535a1fc99b20ae6947629e65"
MODEL_FILES = ("config.json", "tokenizer.json", "onnx/model_quantized.onnx")
SLANG_VERSION = "1"
VERSION = f"mdistilbert-{MODEL_REVISION[:7]}+slang{SLANG_VERSION}"
LABELS = ("negative", "neutral", "positive")
MAX_TOKENS = 256
BATCH = 32
NEUTRAL_BAND = 0.2      # |polarity| below this reads as neutral when blending

# Short forms and slang in Malaysian reviews -> standard Malay / English. Whole words only, case-insensitive.
SLANG = {
    # negation and common short forms
    "x": "tak", "tk": "tak", "xde": "tiada", "takde": "tiada", "tade": "tiada", "xdak": "tiada",
    "xleh": "tak boleh", "xboleh": "tak boleh", "xbest": "tak best", "xsedap": "tak sedap", "xpernah": "tak pernah",
    "tkde": "tiada", "dah": "sudah", "dh": "sudah", "blm": "belum", "lum": "belum",
    "sgt": "sangat", "sgt2": "sangat", "lgsg": "langsung", "lgsung": "langsung", "bnyk": "banyak", "byk": "banyak",
    "sikit": "sedikit", "skit": "sedikit", "mmg": "memang", "btl": "betul", "betol": "betul", "jgk": "juga",
    "jugak": "juga", "tp": "tetapi", "tapi": "tetapi", "pastu": "lepas itu", "lps": "lepas",
    "utk": "untuk", "dgn": "dengan", "yg": "yang", "kt": "di", "kat": "di", "dlm": "dalam", "org": "orang",
    "plak": "pula", "pulak": "pula", "je": "sahaja", "jer": "sahaja", "aje": "sahaja", "sje": "sahaja",
    "camni": "macam ini", "camtu": "macam itu", "cmni": "macam ini", "mcm": "macam", "cam": "macam",
    "ni": "ini", "tu": "itu", "sbb": "sebab", "sbab": "sebab", "trus": "terus", "lg": "lagi",
    # food and service words
    "sdp": "sedap", "sedapp": "sedap", "lmbt": "lambat", "lmbat": "lambat", "mhl": "mahal", "mhal": "mahal",
    "murah2": "murah", "kaw": "pekat", "kaww": "pekat", "padu": "sangat bagus", "power": "sangat bagus",
    "mantap": "sangat bagus", "best": "bagus", "superb": "sangat bagus",
    "siot": "sangat", "gila": "sangat", "giler": "sangat", "nak": "mahu", "nk": "mahu", "x best": "tak bagus",
    "hampeh": "teruk", "haprak": "teruk", "cikai": "sedikit", "ciput": "sedikit", "lembab": "lambat",
    # English texting
    "gd": "good", "v": "very", "vry": "very", "tq": "thank you", "ty": "thank you", "thx": "thanks",
    "pls": "please", "plz": "please", "srsly": "seriously", "w/o": "without", "bcos": "because", "coz": "because",
}
_SLANG_RE = re.compile(r"(?i)(?<![\w'])(" + "|".join(sorted((re.escape(k) for k in SLANG), key=len, reverse=True))
                       + r")(?![\w'])")
_REPEAT = re.compile(r"(\w)\1{2,}")           # "sedappp" -> "sedap", "lambattt" -> "lambat"


def expand_slang(text: str) -> str:
    """'x sedap lgsg, lmbt siot!!' -> 'tak sedap langsung, lambat sangat!!'"""
    t = _REPEAT.sub(r"\1", text)
    return _SLANG_RE.sub(lambda m: SLANG[m.group(1).lower()], t)


class SentimentUnavailable(RuntimeError):
    """The text model could not be loaded (no internet on first use, or a broken download)."""


class TextModel(Protocol):
    def probabilities(self, texts: list[str]) -> np.ndarray:
        """Rows of [p_negative, p_neutral, p_positive]."""


class OnnxSentiment:
    """The pinned DistilBERT sentiment model on onnxruntime (CPU)."""

    def __init__(self, folder: Path):
        try:
            import onnxruntime as ort
            from huggingface_hub import hf_hub_download
            from tokenizers import Tokenizer

            paths = {f: Path(hf_hub_download(MODEL_REPO, f, revision=MODEL_REVISION, cache_dir=str(folder)))
                     for f in MODEL_FILES}
            config = json.loads(paths["config.json"].read_text(encoding="utf-8"))
            id2label = {int(k): v.lower() for k, v in config["id2label"].items()}
            # Column of each of our LABELS in the model's output.
            self._order = [next(i for i, name in id2label.items() if name == label) for label in LABELS]
            self._tok = Tokenizer.from_file(str(paths["tokenizer.json"]))
            self._tok.enable_truncation(MAX_TOKENS)
            self._tok.enable_padding()
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = 1
            self._session = ort.InferenceSession(str(paths["onnx/model_quantized.onnx"]), opts,
                                                 providers=["CPUExecutionProvider"])
            self._inputs = {i.name for i in self._session.get_inputs()}
        except Exception as exc:  # noqa: BLE001 - any failure means "not available right now"
            raise SentimentUnavailable(f"The sentiment model could not be loaded: {exc}") from exc

    def probabilities(self, texts: list[str]) -> np.ndarray:
        out = []
        for i in range(0, len(texts), BATCH):
            enc = self._tok.encode_batch(texts[i:i + BATCH])
            feed = {"input_ids": np.array([e.ids for e in enc], dtype=np.int64),
                    "attention_mask": np.array([e.attention_mask for e in enc], dtype=np.int64)}
            logits = self._session.run(None, {k: v for k, v in feed.items() if k in self._inputs})[0]
            e = np.exp(logits - logits.max(axis=1, keepdims=True))
            out.append((e / e.sum(axis=1, keepdims=True))[:, self._order])
        return np.vstack(out) if out else np.zeros((0, 3))


_model: TextModel | None = None
_lock = threading.Lock()


def get_model() -> TextModel:
    """The text model, loaded (and on first use downloaded) once per process."""
    global _model
    with _lock:
        if _model is None:
            _model = OnnxSentiment(get_settings().data_dir / "models")
        return _model


def set_model(model: TextModel | None) -> None:
    """Swap the text model (tests use a small fake one)."""
    global _model
    with _lock:
        _model = model


@dataclass
class Sentiment:
    label: str                   # negative, neutral, positive
    polarity: float              # -1 .. +1
    confidence: float | None     # how sure the text model is (its top probability); None for stars
    method: str                  # text, stars or blend


def label_for(polarity: float) -> str:
    return "positive" if polarity >= NEUTRAL_BAND else "negative" if polarity <= -NEUTRAL_BAND else "neutral"


def from_stars(rating: float) -> Sentiment:
    label = "positive" if rating >= 4 else "negative" if rating <= 2 else "neutral"
    return Sentiment(label, round((rating - 3) / 2, 3), None, "stars")


def from_text(p: np.ndarray) -> Sentiment:
    return Sentiment(LABELS[int(p.argmax())], round(float(p[2] - p[0]), 3), round(float(p.max()), 3), "text")


def analyse(
    texts: list[str | None],
    ratings: list[float | None],
    model: TextModel | None,
    method: str = "blend",
    slang: bool = True,
) -> list[Sentiment | None]:
    """Sentiment of each review. ``method``: text, stars or blend (text and stars averaged when both exist).
    Without a model (``None``) only star ratings can be read. Reviews with nothing to read give ``None``."""
    want_text = method in ("text", "blend") and model is not None
    idx = [i for i, t in enumerate(texts) if want_text and t and t.strip()]
    probs = model.probabilities([expand_slang(texts[i]) if slang else texts[i] for i in idx]) if idx else []
    by_text = {i: from_text(p) for i, p in zip(idx, probs)}

    out: list[Sentiment | None] = []
    for i, rating in enumerate(ratings):
        t = by_text.get(i)
        s = from_stars(rating) if rating is not None and method in ("stars", "blend") else None
        if t and s and method == "blend":
            pol = round((t.polarity + s.polarity) / 2, 3)
            out.append(Sentiment(label_for(pol), pol, t.confidence, "blend"))
        else:
            out.append(t or s)
    return out
