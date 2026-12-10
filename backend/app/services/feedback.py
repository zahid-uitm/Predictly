"""The business's own customer feedback form: its link, QR code, poster, and a guard against floods of answers.

Customers open the link without signing in, so anyone with it can send an answer. That is the point of a QR code on
the table, and it is kept safe by: a hidden field that people never fill in but simple bots do, a limit of answers
per phone (by IP address) and per business per day, short answers, and a new link whenever the owner wants one (the
old link and QR code stop working). Owners can also remove any single answer.
"""

from __future__ import annotations

import io
import os
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models import FeedbackLink

SOURCE = "feedback"
MAX_COMMENT = 1000
PER_PHONE = (5, 10 * 60)          # at most 5 answers from one address in 10 minutes
PER_DAY = 300                     # at most 300 answers for one business in a day


def today() -> date:
    return datetime.now(ZoneInfo(get_settings().timezone)).date()


def new_token() -> str:
    return secrets.token_urlsafe(9)          # 12 characters, short enough for a QR code that scans easily


def get_or_create(db: Session, business_id: int) -> FeedbackLink:
    link = db.execute(select(FeedbackLink).where(FeedbackLink.business_id == business_id)).scalar_one_or_none()
    if link is None:
        link = FeedbackLink(business_id=business_id, token=new_token(), active=True)
        db.add(link)
        db.commit()
    return link


def form_url(token: str) -> str:
    return f"{get_settings().public_web_url.rstrip('/')}/f/{token}"


def qr_svg(url: str) -> str:
    import segno

    buf = io.BytesIO()
    segno.make(url, error="m").save(buf, kind="svg", scale=8, border=2, xmldecl=False, svgns=True,
                                    dark="#1B2420", light="#FFFFFF")
    svg = buf.getvalue().decode().replace(' class="segno"', "")
    # Scalable to any size in the app: a viewBox instead of a fixed width and height.
    return re.sub(r'width="(\d+)" height="(\d+)"', r'viewBox="0 0 \1 \2"', svg, count=1)


def poster_png(business_name: str, url: str) -> bytes:
    """A printable A6 card for the table: the business name, a bilingual ask, the QR code and the link."""
    import segno
    from PIL import Image, ImageDraw, ImageFont

    w, h = 1240, 1748
    img = Image.new("RGB", (w, h), "#FFFFFF")
    d = ImageDraw.Draw(img)

    def font(size: int, bold: bool = False):
        try:
            import matplotlib

            name = "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"
            return ImageFont.truetype(os.path.join(matplotlib.get_data_path(), "fonts", "ttf", name), size)
        except Exception:  # noqa: BLE001 - any font is better than no poster
            return ImageFont.load_default(size=size)

    def centred(y: int, text: str, f, fill: str) -> int:
        while d.textlength(text, font=f) > w - 120 and len(text) > 4:     # long business names: shorten
            text = text[:-2].rstrip() + "…"
        d.text(((w - d.textlength(text, font=f)) / 2, y), text, font=f, fill=fill)
        return y + f.size + 18

    d.rectangle([0, 0, w, 26], fill="#0F766E")
    y = centred(110, business_name, font(76, True), "#1B2420")
    y = centred(y + 30, "How was your visit?", font(60, True), "#0F766E")
    y = centred(y, "Bagaimana kunjungan anda?", font(52), "#0F766E")

    qr = io.BytesIO()
    segno.make(url, error="m").save(qr, kind="png", scale=22, border=2, dark="#1B2420")
    code = Image.open(qr).convert("RGB")
    side = min(820, code.width)
    code = code.resize((side, side), Image.NEAREST)
    img.paste(code, ((w - side) // 2, y + 40))
    y += 40 + side + 40

    y = centred(y, "Scan to rate us  ·  Imbas untuk beri penilaian", font(40, True), "#1B2420")
    y = centred(y, "1 minute, no name needed  ·  1 minit, tanpa nama", font(36), "#66706B")
    centred(h - 110, url, font(28), "#66706B")
    d.rectangle([0, h - 26, w, h], fill="#0F766E")

    out = io.BytesIO()
    img.save(out, format="PNG", optimize=True)
    return out.getvalue()


class Limiter:
    """Answers per address (sliding window) and per business per day, kept in memory (one API process)."""

    def __init__(self):
        self._lock = threading.Lock()
        self._by_phone: dict[tuple[str, str], deque] = defaultdict(deque)
        self._by_day: dict[tuple[int, date], int] = defaultdict(int)

    def allow(self, token: str, address: str, business_id: int) -> bool:
        limit, window = PER_PHONE
        now = time.monotonic()
        with self._lock:
            q = self._by_phone[(token, address)]
            while q and now - q[0] > window:
                q.popleft()
            day = (business_id, today())
            if len(q) >= limit or self._by_day[day] >= PER_DAY:
                return False
            q.append(now)
            self._by_day[day] += 1
            return True

    def reset(self) -> None:
        with self._lock:
            self._by_phone.clear()
            self._by_day.clear()


limiter = Limiter()
