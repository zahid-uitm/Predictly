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

TODAY = date(2026, 12, 10)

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
    get_settings.cache_clear()
    reset_engine()
    _drop_all()
    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c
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
    assert set(listed["items"][0]) == {"id", "review_date", "rating", "text", "source"}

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
