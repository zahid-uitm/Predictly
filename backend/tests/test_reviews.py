"""Customer reviews: files from any platform or feedback form are recognised, checked, stored once, and summarised."""

from __future__ import annotations

import json
import os
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.data.columns import read_table
from app.data.reviews import check_reviews, ratings
from app.db.session import reset_engine
from app.ml import aspects as asp
from app.ml import sentiment as sm
from app.services import review_sentiment

TODAY = date(2026, 12, 10)


class FakeModel:
    """Stands in for the ONNX model in tests: reads a few words, like a tiny sentiment model would."""
    GOOD, BAD = ("sedap", "terbaik", "good", "mesra"), ("slow", "lambat", "kotor", "tak sedap", "kecewa")

    def __init__(self):
        self.seen: list[str] = []

    def probabilities(self, texts):
        import numpy as np
        self.seen += texts
        rows = []
        for t in texts:
            t = t.lower()
            bad, good = any(w in t for w in self.BAD), any(w in t for w in self.GOOD) and "tak sedap" not in t
            rows.append([0.8, 0.1, 0.1] if bad else [0.1, 0.1, 0.8] if good else [0.2, 0.6, 0.2])
        return np.array(rows)

GOOGLE_EXPORT = b"""author_title,review_id,review_rating,review_datetime_utc,review_text
Ali B,Ch1,5,12/01/2026 03:12:45,"Nasi lemak sedap gila, sambal power!"
Mei Ling,Ch2,2,11/28/2026 11:40:02,"Waited 40 minutes for teh tarik. Service very slow."
Raj,Ch3,4,11/30/2026 08:01:10,
"""

FEEDBACK_FORM = """Borang Maklum Balas Pelanggan
Tarikh,Nama,Bagaimana pengalaman anda hari ini?,Markah (1-10)
5 Dis 2026,Siti,Roti canai rangup dan teh tarik manis sedap,9
6 Dis 2026,Ahmad,Tempat agak kotor dan lambat,3
7 Dis 2026,,,
""".encode()


def _check(content: bytes, **kw):
    return check_reviews(read_table(content), today=TODAY, **kw)


# ---------------------------------------------------------------- file checks
def test_google_style_export_is_recognised_and_names_are_left_out():
    res = _check(GOOGLE_EXPORT)
    assert res.ok, res.issues
    assert res.mapping["fields"] == {"review_id": "review_id", "date": "review_datetime_utc", "text": "review_text",
                                     "rating": "review_rating"}
    assert "author_title" in res.mapping["unused"]
    assert "Reviewer names are not stored." in res.notes
    assert "author" not in " ".join(res.data.columns)
    # 11/28 proves the export is month-first, so 12/01 is 1 December.
    assert sorted(res.data["date"]) == [date(2026, 11, 28), date(2026, 11, 30), date(2026, 12, 1)]
    s = res.summary()
    assert s["valid_rows"] == 3 and s["with_text"] == 2 and s["with_rating"] == 3 and s["avg_rating"] == 3.67


def test_malay_feedback_form_with_scores_out_of_ten():
    res = _check(FEEDBACK_FORM)
    assert res.mapping["fields"] == {"date": "Tarikh", "text": "Bagaimana pengalaman anda hari ini?",
                                     "rating": "Markah (1-10)"}
    assert res.mapping["confidence"]["text"] == "low"     # found by its content: the owner is asked to check
    assert res.data["rating"].tolist() == [4.5, 1.5]
    assert any("out of 10" in n for n in res.notes)
    assert [(e.line, e.message) for e in res.issues if e.severity == "error"] == [(5, "Review has no text and no rating.")]


@pytest.mark.parametrize("raw,expected", [
    (["5", "4", "1"], [5.0, 4.0, 1.0]),
    (["4/5", "8/10", "3 stars"], [4.0, 4.0, 3.0]),
    (["★★★★☆", "★★"], [4.0, 2.0]),
    (["9", "10", "0"], [4.5, 5.0, 1.0]),            # out of 10
])
def test_ratings(raw, expected):
    import pandas as pd

    stars, _ = ratings(pd.Series(raw))
    assert stars.tolist() == expected


def test_bad_rows_are_reported_and_duplicates_removed():
    res = _check(b"""date,review,stars
2026-12-01,Great kopi,5
2026-12-01,Great kopi,5
2026-12-02,Too sweet,9 stars
2027-01-01,From the future,4
""")
    errors = sorted((e.line, e.message) for e in res.issues if e.severity == "error")
    assert errors == [(4, "Rating must be between 1 and 5 stars."), (5, "Date is in the future.")]
    assert len(res.data) == 1
    assert any("duplicate" in w.message for w in res.issues if w.severity == "warning")


def test_rating_only_and_text_only_files_both_work():
    assert _check(b"date,rating\n2026-12-01,4\n").ok
    assert _check(b"date,comment\n2026-12-01,Sedap tapi mahal sikit\n").ok
    res = _check(b"date,customer\n2026-12-01,Ali\n")
    assert res.fatal and "Missing required column" in res.issues[0].message


# ---------------------------------------------------------------- API
@pytest.fixture(scope="module")
def client(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("reviews")
    mp = pytest.MonkeyPatch()
    db_url = os.environ.get("PREDICTLY_TEST_DATABASE_URL") or f"sqlite:///{(tmp / 'test.db').as_posix()}"
    mp.setenv("PREDICTLY_DATABASE_URL", db_url)
    mp.setenv("PREDICTLY_ARTIFACTS_DIR", str(tmp / "artifacts"))
    mp.setenv("PREDICTLY_DATA_DIR", str(tmp / "files"))
    get_settings.cache_clear()
    reset_engine()
    _drop_all()
    sm.set_model(FakeModel())
    review_sentiment.reset()
    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c
    sm.set_model(None)
    review_sentiment.reset()
    _drop_all()
    reset_engine()
    get_settings.cache_clear()
    mp.undo()


def _drop_all():
    from app.db import models  # noqa: F401
    from app.db.session import Base, get_engine

    Base.metadata.drop_all(get_engine())


def _register(client, email):
    r = client.post("/auth/register", json={"email": email, "password": "s3cret-pass", "business_name": "Kopi Corner"})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _upload(client, h, content, preview=False, columns=None):
    data = {"columns": json.dumps(columns)} if columns else None
    return client.post(f"/reviews/import?preview={str(preview).lower()}", headers=h,
                       files={"file": ("reviews.csv", content, "text/csv")}, data=data)


def test_import_stores_each_review_once_and_summarises(client):
    h = _register(client, "reviews@cafe.my")
    r = _upload(client, h, GOOGLE_EXPORT, preview=True)
    assert r.status_code == 200 and not r.json()["imported"]
    assert client.get("/reviews", headers=h).json()["total"] == 0          # preview stores nothing

    r = _upload(client, h, GOOGLE_EXPORT)
    assert r.json()["imported"] and r.json()["added"] == 3 and r.json()["already_had"] == 0
    r = _upload(client, h, GOOGLE_EXPORT)                                 # the same file again
    assert r.json()["added"] == 0 and r.json()["already_had"] == 3

    listed = client.get("/reviews?limit=2", headers=h).json()
    assert listed["total"] == 3 and len(listed["items"]) == 2
    assert listed["items"][0]["review_date"] == "2026-12-01"               # newest first
    assert set(listed["items"][0]) == {"id", "review_date", "rating", "text", "source", "sentiment", "polarity",
                                       "sentiment_method", "aspects"}

    s = client.get("/reviews/summary", headers=h).json()
    assert s["total"] == 3 and s["with_text"] == 2 and s["avg_rating"] == 3.67
    assert s["stars"] == {"1": 0, "2": 1, "3": 0, "4": 1, "5": 1}
    assert s["by_source"] == [{"source": "upload", "count": 3, "avg_rating": 3.67}]
    assert [m["month"] for m in s["monthly"]] == ["2026-11", "2026-12"]

    # Another business sees none of it.
    other = _register(client, "reviews2@cafe.my")
    assert client.get("/reviews/summary", headers=other).json()["total"] == 0

    assert client.delete("/reviews", headers=h).json() == {"deleted": 3}
    assert client.get("/reviews", headers=h).json()["total"] == 0


def test_owner_choice_is_remembered_for_review_files(client):
    h = _register(client, "reviewcols@cafe.my")
    odd = b"When,What they said,Customer\n2026-12-01,ok,Ali\n2026-12-02,ok,Siti\n"
    r = _upload(client, h, odd, preview=True)
    assert r.status_code == 422 and "text" not in r.json()["columns"]["fields"]   # "ok" is too short to tell

    choice = {"date": "When", "text": "What they said", "rating": None}
    assert _upload(client, h, odd, columns=choice).json()["added"] == 2
    again = _upload(client, h, odd, preview=True).json()
    assert again["columns"]["source"] == "saved" and again["columns"]["fields"]["text"] == "What they said"


def test_sales_and_review_layouts_do_not_mix(client):
    h = _register(client, "mixed@cafe.my")
    sales = b"date,item,qty,sales\n2026-12-01,Kopi,3,7.50\n"
    r = client.post("/datasets/import?train=false", headers=h, files={"file": ("s.csv", sales, "text/csv")})
    assert r.status_code == 200
    # The same column names as a review file are matched for reviews, not from the saved sales layout.
    r = _upload(client, h, sales, preview=True)
    assert r.json()["columns"]["source"] == "detected"


# ---------------------------------------------------------------- sentiment
def test_slang_is_expanded_before_the_model_reads_it():
    assert sm.expand_slang("x sedap lgsg, lmbt siot!!") == "tak sedap langsung, lambat sangat!!"
    assert sm.expand_slang("Sedappp gila. Tq") == "Sedap sangat. thank you"
    assert sm.expand_slang("2x order, xbox") == "2x order, xbox"          # only whole words change


def test_text_stars_and_blend():
    m = FakeModel()
    texts, stars = ["Sedap, staff mesra", "Lambat sangat", None, "Sedap tapi lambat"], [5, 4, 2, None]
    blend = sm.analyse(texts, stars, m)
    assert [s.label for s in blend] == ["positive", "neutral", "negative", "negative"]
    assert [s.method for s in blend] == ["blend", "blend", "stars", "text"]
    assert blend[0].polarity == 0.85 and blend[1].polarity == -0.1     # (0.7 + 1) / 2 and (-0.7 + 0.5) / 2
    assert [s.label for s in sm.analyse(texts, stars, m, method="stars")[:3]] == ["positive", "positive", "negative"]
    assert sm.analyse(["Sedap"], [None], None) == [None]                 # no model, no stars: nothing to read
    assert sm.analyse(["x sedap"], [None], m)[0].label == "negative"     # "x sedap" means not tasty
    assert sm.analyse(["x sedap"], [None], m, slang=False)[0].label == "positive"


def test_sentiment_is_read_after_upload_and_can_be_filtered(client):
    h = _register(client, "feelings@cafe.my")
    assert _upload(client, h, GOOGLE_EXPORT).json()["added"] == 3
    items = {i["text"]: i for i in client.get("/reviews", headers=h).json()["items"]}
    assert items["Nasi lemak sedap gila, sambal power!"]["sentiment"] == "positive"
    slow = items["Waited 40 minutes for teh tarik. Service very slow."]
    assert slow["sentiment"] == "negative" and slow["sentiment_method"] == "blend"
    assert items[None]["sentiment_method"] == "stars" and items[None]["sentiment"] == "positive"

    s = client.get("/reviews/summary", headers=h).json()["sentiment"]
    assert (s["positive"], s["neutral"], s["negative"]) == (2, 0, 1)
    assert s["pending"] == 0 and s["analysed"] == 3 and s["model"] == review_sentiment.VERSION
    bad = client.get("/reviews?sentiment=negative", headers=h).json()
    assert bad["total"] == 1 and bad["items"][0]["text"].startswith("Waited")
    assert client.get("/reviews?sentiment=angry", headers=h).status_code == 422


def test_without_the_model_stars_are_read_and_text_waits(client):
    h = _register(client, "offline@cafe.my")
    sm.set_model(None)
    real = sm.OnnxSentiment
    sm.OnnxSentiment = lambda folder: (_ for _ in ()).throw(sm.SentimentUnavailable("no internet"))
    try:
        _upload(client, h, FEEDBACK_FORM)
        s = client.get("/reviews/summary", headers=h).json()["sentiment"]
        assert s["stars_only"] == 2 and s["pending"] == 2 and "no internet" in s["error"] and not s["running"]
    finally:
        sm.OnnxSentiment = real
        sm.set_model(FakeModel())
    r = client.post("/reviews/analyse", headers=h).json()       # model back: read them again with the text
    assert r["started"]
    s = client.get("/reviews/summary", headers=h).json()["sentiment"]
    assert s["pending"] == 0 and s["stars_only"] == 0 and s["error"] is None
    assert (s["positive"], s["negative"]) == (1, 1)


# ---------------------------------------------------------------- aspects
def test_reviews_are_split_into_clauses_at_turns():
    assert asp.clauses("Mee goreng mamak best, tapi parking susah.") == ["Mee goreng mamak best", "parking susah"]
    assert asp.clauses("Food ok but the place is a bit dirty!") == ["Food ok", "the place is a bit dirty"]
    assert asp.clauses("Sedap walaupun mahal sikit") == ["Sedap", "mahal sikit"]


@pytest.mark.parametrize("clause,aspects", [
    ("Nasi lemak sedap gila", ["food"]),
    ("Waited 40 minutes for teh tarik", ["drinks", "waiting"]),
    ("staff tak layan", ["service"]),
    ("Harga berpatutan", ["price"]),
    ("RM15 for this?", ["price"]),
    ("Portion ciput", ["portion"]),
    ("Tandas kotor", ["cleanliness"]),
    ("aircond sejuk, wifi laju", ["place"]),           # "air" in "aircond" is not a drink
    ("lmbt siot", ["waiting"]),                         # slang: "lmbt" is "lambat"
    ("Will come again", []),
])
def test_aspects_found_in_malay_english_and_slang(clause, aspects):
    assert asp.find_aspects(clause) == aspects


@pytest.mark.parametrize("clause,score", [
    ("sedap", 1.0), ("tak sedap", -0.8), ("x sedap lgsg", -0.8), ("tak mahal", 0.5), ("not very clean", -0.8),
    ("kurang sedap", -0.8), ("staff tak layan", -0.4), ("Portion ciput", -1.0), ("Biasa je", 0.0), ("Will come again", None),
])
def test_opinion_words_understand_negation(clause, score):
    assert asp.opinion_score(clause) == score


def test_each_aspect_gets_its_own_feeling():
    texts = ["Mee goreng sedap, tapi tempat kotor", "Service slow", None, "Will come again"]
    hits = asp.analyse_aspects(texts, [3, None, 5, 4], FakeModel())
    assert [(h.aspect, h.label) for h in hits[0]] == [("food", "positive"), ("cleanliness", "negative"),
                                                       ("place", "negative")]
    assert hits[0][1].snippet == "tempat kotor"
    assert [(h.aspect, h.label) for h in hits[1]] == [("service", "negative"), ("waiting", "negative")]
    assert hits[2] == [] and hits[3] == []
    # The opinion words decide when the model is unsure: a model that reads everything as neutral still gets it.
    class Unsure:
        def probabilities(self, t):
            import numpy as np
            return np.array([[0.2, 0.6, 0.2]] * len(t))
    assert asp.analyse_aspects(["Staff kasar"], [None], Unsure())[0][0].label == "negative"
    assert asp.analyse_aspects(["Staff kasar"], [None], Unsure(), lexicon=False)[0][0].label == "neutral"


def test_aspects_are_summarised_and_filterable(client):
    h = _register(client, "aspects@cafe.my")
    assert _upload(client, h, GOOGLE_EXPORT).json()["added"] == 3
    s = {a["aspect"]: a for a in client.get("/reviews/summary", headers=h).json()["aspects"]}
    assert set(s) == {"food", "drinks", "service", "waiting"}
    assert s["food"]["positive"] == 1 and s["food"]["example_good"] == "Nasi lemak sedap gila"
    assert s["service"]["negative"] == 1 and s["service"]["example_bad"] == "Service very slow"
    assert s["service"]["share"] == 0.5                                # 1 of the 2 reviews with text

    bad_service = client.get("/reviews?aspect=service&sentiment=negative", headers=h).json()
    assert bad_service["total"] == 1 and bad_service["items"][0]["text"].startswith("Waited")
    assert {a["aspect"] for a in bad_service["items"][0]["aspects"]} == {"drinks", "service", "waiting"}
    assert client.get("/reviews?aspect=service&sentiment=positive", headers=h).json()["total"] == 0
    assert client.get("/reviews?aspect=parking", headers=h).status_code == 422
    assert client.delete("/reviews", headers=h).json() == {"deleted": 3}
    assert client.get("/reviews/summary", headers=h).json()["aspects"] == []


# ---------------------------------------------------------------- reviews and sales
def _products(*names):
    import pandas as pd
    return pd.DataFrame({"product_id": [f"P{i}" for i in range(len(names))], "product_name": list(names)})


def test_menu_items_are_found_by_their_names_and_short_forms():
    from app.ml.review_sales import MenuMatcher
    m = MenuMatcher.build(_products("Nasi Lemak Ayam", "Nasi Lemak Biasa", "Teh Tarik", "Teh Tarik Ais", "Iced Milo",
                                    "Mee Goreng Mamak", "Latte", "Iced Latte", "Air"))
    found = lambda t: [m.display[p] for p, _ in m.find(t)]
    assert found("Nasi lemak sedap gila") == ["Nasi Lemak"]                  # both nasi lemak products
    assert m.phrases["nasi lemak"] == ["P0", "P1"] and m.phrases["teh tarik"] == ["P2", "P3"]
    assert found("Milo ais sedap") == ["Iced Milo"]                          # "iced" dropped from the name
    assert found("Mee goreng mamak best") == ["Mee Goreng Mamak"]
    assert found("Mee goreng pun ok") == ["Mee Goreng Mamak"]
    assert found("latte pahit") == ["Latte"]
    assert found("Teh tarik kaw tapi nasi lemak ayam keras") == ["Teh Tarik", "Nasi Lemak Ayam"]
    assert found("Tempat best") == []                                        # "Air" is too short to look for


def test_menu_mentions_with_feeling_and_sales():
    import pandas as pd
    days = pd.date_range("2026-10-15", "2026-12-09").date
    sales = pd.DataFrame([{"date": d, "product_id": pid, "product_name": name,
                           "net_sales": (100.0 if d > date(2026, 11, 11) else 80.0) if pid == "P0" else 50.0}
                          for d in days for pid, name in [("P0", "Nasi Lemak Ayam"), ("P1", "Roti Canai")]])
    reviews = pd.DataFrame({"id": [1, 2, 3, 4], "review_date": [date(2026, 12, 1)] * 4,
                            "text": ["Nasi lemak sedap", "Roti canai keras, nasi lemak ok", "Roti canai liat",
                                     "Datang lagi"],
                            "polarity": [0.9, -0.2, -0.5, 0.5]})
    items = {i["item"]: i for i in menu_mentions_for(reviews, sales)}
    assert set(items) == {"Nasi Lemak Ayam", "Roti Canai"}
    n = items["Nasi Lemak Ayam"]
    assert n["mentions"] == 2 and n["positive"] == 2 and n["rank"] == 1 and n["products_total"] == 2
    assert n["sales_change"] == 25.0 and n["sales_28d"] == 2800.0         # 28 x 100 against 28 x 80
    cake = {"date": date(2026, 12, 1), "product_id": "P9", "product_name": "Burnt Cheesecake", "net_sales": 10.0}
    more = menu_mentions_for(pd.DataFrame({"id": [9], "review_date": [date(2026, 12, 1)],
                                           "text": ["Burnt cheesecake sedap"], "polarity": [None]}),
                             pd.concat([sales, pd.DataFrame([cake])]))
    assert more[0]["item"] == "Burnt Cheesecake" and more[0]["positive"] == 1    # "burnt" is its name here
    r = items["Roti Canai"]
    assert r["negative"] == 2 and r["example_bad"] in ("Roti canai keras", "Roti canai liat")
    assert r["sales_change"] == 0.0 and r["rank"] == 2


def menu_mentions_for(reviews, sales):
    from app.ml.review_sales import menu_mentions
    return menu_mentions(reviews, sales)


def _weeks(n, mood, effect=0.3, seed=1):
    """n weeks of reviews (from week 4) whose mood sets the sales level of the week after; other weeks sell 1000."""
    import numpy as np
    import pandas as pd
    from datetime import timedelta
    rng = np.random.default_rng(seed)
    start = date(2026, 1, 5)                                     # a Monday
    pol = [mood(i, rng) for i in range(n)]
    level = {i + 5: 1000 * (1 + effect * p) for i, p in enumerate(pol)}
    sales = [{"date": start + timedelta(days=7 * w + d), "net_sales": level.get(w, 1000) / 7}
             for w in range(n + 6) for d in range(7)]
    reviews = [{"review_date": start + timedelta(days=7 * (i + 4) + k), "polarity": p, "label": sm.label_for(p)}
               for i, p in enumerate(pol) for k in range(3)]
    return pd.DataFrame(reviews), pd.DataFrame(sales)


def test_weekly_mood_is_compared_with_sales_the_week_after():
    from app.ml.review_sales import weekly_link
    reviews, sales = _weeks(16, lambda i, rng: float(rng.uniform(-1, 1)))
    res = weekly_link(reviews, sales)
    assert res["weeks_compared"] >= 8
    link = res["link"]
    assert link["r"] > 0.6 and link["strength"] == "strong" and link["direction"] == "together"
    assert link["p_value"] < 0.05
    assert link["after_complaints"] < link["after_others"]
    assert res["weeks"][0]["reviews"] == 3 and "sales_vs_usual" in res["weeks"][0]


def test_part_weeks_of_sales_are_left_out():
    import pandas as pd
    from app.ml.review_sales import weekly_link
    reviews, sales = _weeks(16, lambda i, rng: float(rng.uniform(-1, 1)))
    cut = sales[sales["date"] <= sales["date"].max() - pd.Timedelta(days=5)]      # last week: only 2 days
    weeks = {w["week"]: w for w in weekly_link(reviews, cut)["weeks"]}
    last_monday = max(pd.Timestamp(d) for d in cut["date"]).date()
    last_monday = (last_monday - pd.Timedelta(days=last_monday.weekday())).isoformat()
    assert last_monday not in weeks or weeks[last_monday]["sales"] is None


def test_no_conclusion_from_too_few_weeks_or_no_link():
    from app.ml.review_sales import MIN_WEEKS, weekly_link
    reviews, sales = _weeks(5, lambda i, rng: float(rng.uniform(-1, 1)))
    res = weekly_link(reviews, sales)
    assert res["link"] is None and res["weeks_compared"] < MIN_WEEKS and res["weeks"]
    reviews, sales = _weeks(16, lambda i, rng: float(rng.uniform(-1, 1)), effect=0.0)
    assert weekly_link(reviews, sales)["link"] is None           # sales never change: nothing to compare
    import pandas as pd
    assert weekly_link(pd.DataFrame(columns=["review_date", "polarity", "label"]), sales)["link"] is None


def test_sales_link_endpoint(client):
    h = _register(client, "link@cafe.my")
    assert client.get("/reviews/sales-link", headers=h).json()["has_sales"] is False
    sales = b"date,item,qty,sales\n2026-11-25,Nasi Lemak Ayam,10,85.00\n2026-11-30,Teh Tarik,20,50.00\n"
    assert client.post("/datasets/import?train=false", headers=h,
                       files={"file": ("s.csv", sales, "text/csv")}).status_code == 200
    _upload(client, h, GOOGLE_EXPORT)
    body = client.get("/reviews/sales-link", headers=h).json()
    assert body["has_sales"] and body["link"] is None and body["min_weeks"] == 8
    items = {i["item"]: i for i in body["items"]}
    assert set(items) == {"Nasi Lemak Ayam", "Teh Tarik"}          # one nasi lemak product: shown by its name
    assert items["Nasi Lemak Ayam"]["positive"] == 1 and items["Teh Tarik"]["mentions"] == 1
