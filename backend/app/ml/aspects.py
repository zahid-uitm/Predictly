"""What customers talk about in a review (food, service, price...) and how they feel about each.

Aspect-based sentiment in two steps:

1. Split the review into clauses: at sentence ends, commas and words that turn the meaning ("tapi", "but",
   "walaupun"...). "Mee goreng best, tapi parking susah" -> "Mee goreng best" | "parking susah".
2. Find the aspects each clause mentions with a word list in Malay, English and Malaysian short forms.
3. Read how the clause feels. The sentiment model (app/ml/sentiment.py) is unsure on short clauses ("parking susah",
   "staff tak layan" read as neutral), so it is combined with a list of opinion words in Malay and English that
   understands negation ("tak sedap", "not clean"). When the clause has opinion words they weigh 65%, the model 35%;
   without any, the model alone decides. An aspect mentioned in several clauses of one review gets their average.

A review of one clause that also has stars is blended with the stars, like the review's overall sentiment.

Known limits (see scripts/evaluate_sentiment.py to measure them): a clause about two aspects gives both the same
feeling ("Waited 40 minutes for teh tarik" is about waiting, but drinks is marked too); aspects described with words
not in the list are missed; sarcasm is read literally.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.ml import sentiment as sm

VERSION = "2"        # 2: "layan" (to serve / attend to) as an opinion word: "staff tak layan"
LEXICON_WEIGHT = 0.65

# Opinion words (after slang expansion) -> how positive (+) or negative (-). Whole words.
OPINION: dict[str, float] = {
    # good
    "sedap": 1, "best": 1, "bagus": 1, "terbaik": 1, "mantap": 1, "power": 1, "padu": 1, "puas": 1, "suka": 1,
    "good": 1, "great": 1, "nice": 1, "delicious": 1, "tasty": 1, "excellent": 1, "awesome": 1, "love": 1,
    "loved": 1, "amazing": 1, "perfect": 1, "recommended": 1, "recommend": 1, "fresh": 1, "segar": 1,
    "rangup": 1, "crispy": 1, "pekat": 0.7, "berbaloi": 1, "worth": 1, "berpatutan": 1, "murah": 0.7,
    "affordable": 1, "reasonable": 0.7, "cheap": 0.5, "mesra": 1, "peramah": 1, "friendly": 1, "helpful": 1,
    "polite": 1, "sopan": 1, "layan": 0.5, "melayan": 0.5, "attentive": 1, "cepat": 1, "fast": 1, "quick": 1, "laju": 0.7, "bersih": 1, "clean": 1,
    "selesa": 1, "comfortable": 1, "cozy": 1, "cosy": 1, "spacious": 1, "luas": 0.7, "generous": 1,
    "kenyang": 0.7, "banyak": 0.3, "besar": 0.3, "ok": 0.3, "okay": 0.3, "boleh": 0.2, "lembut": 0.5,
    "panas": 0.2, "sejuk": 0.2, "wangi": 1, "cantik": 1, "beautiful": 1, "smooth": 0.7, "consistent": 0.7,
    # bad
    "teruk": -1, "kecewa": -1, "hampa": -1, "menyesal": -1, "bad": -1, "terrible": -1, "awful": -1,
    "worst": -1, "disappointed": -1, "disappointing": -1, "horrible": -1, "poor": -1, "never": -0.5,
    "lambat": -1, "slow": -1, "lama": -0.5, "lewat": -1, "waited": -0.5, "delay": -1, "late": -1,
    "mahal": -1, "expensive": -1, "overpriced": -1, "pricey": -0.7, "kotor": -1, "dirty": -1, "filthy": -1,
    "busuk": -1, "smelly": -1, "melekit": -1, "sticky": -0.7, "lalat": -1, "lipas": -1, "kasar": -1,
    "rude": -1, "sombong": -1, "masam": -0.7, "salah": -0.7, "wrong": -0.7, "ignored": -1, "susah": -0.7,
    "difficult": -0.7, "bising": -0.7, "noisy": -0.7, "sesak": -0.7, "crowded": -0.5, "sempit": -0.7,
    "cramped": -0.7, "keras": -0.7, "liat": -0.7, "hangit": -1, "burnt": -1, "basi": -1, "stale": -1,
    "masin": -0.7, "salty": -0.7, "tawar": -0.7, "bland": -0.7, "berminyak": -0.7, "oily": -0.7,
    "sedikit": -0.3, "ciput": -1, "cikai": -1, "small": -0.3, "kecil": -0.3, "cold": -0.3,
    "hambar": -1, "pahit": -0.5, "cair": -0.5, "watery": -0.7, "biasa": 0, "average": 0, "normal": 0,
}
NEGATORS = {"tak", "tidak", "bukan", "not", "no", "never", "kurang", "x", "tiada", "takde", "isn't", "wasn't",
            "aren't", "don't", "didn't", "doesn't", "nothing", "tanpa", "without", "less"}
_WORD = re.compile(r"[\w']+")

# Aspect -> word stems. A stem matches at the start of a word ("bersih" matches "bersihkan"; "kebersihan" is listed).
# Multi-word entries match as a phrase. Matched on the review as written and after slang expansion.
ASPECTS: dict[str, tuple[str, ...]] = {
    "food": ("food", "makanan", "makan", "rasa", "taste", "tasty", "delicious", "sedap", "flavo", "bland", "salty",
             "masin", "pedas", "spicy", "nasi", "mee", "mi goreng", "roti", "ayam", "chicken", "daging", "beef",
             "ikan", "fish", "sambal", "kuah", "curry", "kari", "menu", "dish", "hidangan", "burger", "hangit",
             "burnt", "basi", "stale", "fresh", "segar", "rangup", "crispy", "overcooked", "undercooked", "lauk",
             "sup", "soup", "kek", "cake", "dessert", "pastry", "breakfast", "sarapan", "lunch", "dinner"),
    "drinks": ("drink", "minuman", "air", "teh", "tea", "kopi", "coffee", "latte", "milo", "sirap", "jus", "juice",
               "tarik", "smoothie", "cendol", "bandung", "nescafe", "cappuccino", "matcha", "boba"),
    "service": ("service", "servis", "layan", "layanan", "staff", "pekerja", "waiter", "waitress", "cashier",
                "juruwang", "friendly", "mesra", "peramah", "rude", "kasar", "sombong", "attitude", "sikap",
                "helpful", "polite", "sopan", "senyum", "smile", "owner", "tauke", "boss", "abang", "akak",
                "order salah", "wrong order", "salah order", "ignored"),
    "waiting": ("wait", "tunggu", "menunggu", "lambat", "slow", "cepat", "quick", "fast", "lama", "minit", "minute",
                "queue", "beratur", "delay", "lewat", "took forever", "segera"),
    "price": ("price", "harga", "mahal", "expensive", "murah", "cheap", "affordable", "berpatutan", "value",
              "berbaloi", "worth", "overpriced", "pricey", "bayar", "charge", "caj", "cukai"),
    "portion": ("portion", "porsi", "kuantiti", "quantity", "kenyang", "generous", "ciput", "cikai", "sikit sangat",
                "sedikit sangat", "too little", "small serving"),
    "cleanliness": ("clean", "bersih", "kebersihan", "kotor", "dirty", "filthy", "tandas", "toilet", "washroom",
                    "lalat", "flies", "lipas", "cockroach", "smelly", "busuk", "bau", "hygien", "sticky", "melekit"),
    "place": ("place", "tempat", "suasana", "ambien", "ambian", "atmosphere", "selesa", "comfort", "aircond",
              "air-cond", "air cond", "cozy", "cosy", "parking", "parkir", "letak kereta", "bising", "noisy",
              "crowded", "sesak", "seat", "kerusi", "meja", "table", "wifi", "music", "muzik", "view", "decor",
              "deko", "spacious", "luas", "sempit", "cramped", "panas sangat", "too hot", "kedai", "restoran",
              "restaurant", "cafe", "kafe"),
}
# Words that look like an aspect word but are not ("air" in "air cond", "makan masa" = takes time).
_NOT = {"air": re.compile(r"\bair[\s-]?cond"), "makan": re.compile(r"\bmakan\s+(?:masa|lama)\b")}
_PATTERNS = {a: [(w, re.compile(r"(?<![\w])" + re.escape(w).replace(r"\ ", r"\s+")
                                + (r"(?![\w])" if w in ("air", "mi goreng", "teh", "mee", "mi", "sup", "kek",
                                                       "lama", "bau", "meja", "abang", "akak", "boss", "seat",
                                                       "caj", "tea", "ikan", "rasa", "air cond", "view")
                                   else "")))
                 for w in words] for a, words in ASPECTS.items()}
_PATTERNS["price"].append(("RM15", re.compile(r"(?<![\w])rm\s?\d")))        # a price in ringgit

_SPLIT = re.compile(r"[.!?;\n]+|,|\s+-\s+|\b(?:but|however|though|although|except|tapi|tetapi|cuma|cuman|namun|"
                    r"walaupun|walau|kecuali|sayang(?:nya)?)\b", re.IGNORECASE)
MAX_SNIPPET = 160


@dataclass
class AspectHit:
    aspect: str
    label: str           # negative, neutral, positive
    polarity: float      # -1 .. +1
    snippet: str         # the clause it was read from, as the customer wrote it


def clauses(text: str) -> list[str]:
    return [c.strip(" \t-–—:()\"'") for c in _SPLIT.split(text) if c and len(c.strip(" \t-–—:()\"'")) >= 3]


def find_aspects(clause: str) -> list[str]:
    """Aspects a clause talks about, in the order of ASPECTS."""
    found = []
    for variant in {clause.lower(), sm.expand_slang(clause).lower()}:
        for aspect, pats in _PATTERNS.items():
            if aspect in found:
                continue
            for word, pat in pats:
                for m in pat.finditer(variant):
                    blocker = _NOT.get(word)
                    if blocker and blocker.match(variant, m.start()):
                        continue
                    found.append(aspect)
                    break
                if aspect in found:
                    break
    return [a for a in ASPECTS if a in found]


def opinion_score(clause: str) -> float | None:
    """Average of the opinion words in a clause (-1 .. +1), flipped after a negator within two words before it
    ("tak sedap", "not very clean"). None when the clause has no opinion words."""
    words = []
    for w in _WORD.findall(clause.lower()):       # a word as written first ("ciput"), else its expansion ("lmbt")
        words += [w] if w in OPINION or w in NEGATORS else _WORD.findall(sm.expand_slang(w).lower())
    scores = []
    for i, w in enumerate(words):
        if w in OPINION and OPINION[w] != 0:
            neg = any(x in NEGATORS for x in words[max(0, i - 2):i])
            scores.append(-OPINION[w] * (0.8 if OPINION[w] > 0 else 0.5) if neg else OPINION[w])
        elif w in OPINION:
            scores.append(0.0)
    return round(sum(scores) / len(scores), 3) if scores else None


def analyse_aspects(
    texts: list[str | None], ratings: list[float | None], model: sm.TextModel, slang: bool = True,
    lexicon: bool = True,
) -> list[list[AspectHit]]:
    """For each review, the aspects it mentions with their feeling. One model call for all clauses.
    ``lexicon=False`` uses the model alone (to measure what the opinion words add)."""
    work: list[tuple[int, str, list[str]]] = []          # (review index, clause, aspects)
    for i, text in enumerate(texts):
        if not text or not text.strip():
            continue
        for c in clauses(text):
            found = find_aspects(c)
            if found:
                work.append((i, c, found))
    probs = model.probabilities([sm.expand_slang(c) if slang else c for _, c, _ in work]) if work else []
    n_clauses = {i: len(clauses(t)) for i, t in enumerate(texts) if t}

    per_review: dict[int, dict[str, list[tuple[float, str]]]] = {}
    for (i, c, found), p in zip(work, probs):
        pol = float(p[2] - p[0])
        lex = opinion_score(c) if lexicon else None
        if lex is not None:
            pol = LEXICON_WEIGHT * lex + (1 - LEXICON_WEIGHT) * pol
        if n_clauses.get(i) == 1 and ratings[i] is not None:      # one-clause review: its stars speak for it too
            pol = (pol + (ratings[i] - 3) / 2) / 2
        for a in found:
            per_review.setdefault(i, {}).setdefault(a, []).append((pol, c))

    out: list[list[AspectHit]] = []
    for i in range(len(texts)):
        hits = []
        for a, readings in per_review.get(i, {}).items():
            pol = round(sum(x for x, _ in readings) / len(readings), 3)
            snippet = max(readings, key=lambda r: abs(r[0]))[1][:MAX_SNIPPET]
            hits.append(AspectHit(a, sm.label_for(pol), pol, snippet))
        out.append(sorted(hits, key=lambda h: list(ASPECTS).index(h.aspect)))
    return out
