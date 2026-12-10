import asyncio
import logging
import re
import time

import httpx

from app import config

log = logging.getLogger(__name__)

# Nominatim просит не чаще раза в секунду, понятный User-Agent и кеш —
# поэтому запросы идут по одному (через lock) и запоминаются
MIN_GAP = 1.1
MAX_WAITING = 20

_cache: dict[str, dict | None] = {}
_lock = asyncio.Lock()
_waiting = 0


async def _search(query: str, area: dict) -> dict | None:
    """None — адреса нет. Если сервис не ответил, будет исключение."""
    # ищем только в окрестностях города, иначе «Абая 52» найдётся в другом городе
    box = f"{area['lng'] - 0.35},{area['lat'] + 0.25},{area['lng'] + 0.35},{area['lat'] - 0.25}"
    params = {
        "q": query,
        "format": "jsonv2",
        "limit": "1",
        "countrycodes": "kz",
        "viewbox": box,
        "bounded": "1",
        "accept-language": "ru",
    }
    user_agent = f"Partiya/1.0 ({config.CLIENT_ORIGINS[0] if config.CLIENT_ORIGINS else 'board games meetup'})"
    async with httpx.AsyncClient(timeout=5) as client:
        resp = await client.get(
            "https://nominatim.openstreetmap.org/search",
            params=params,
            headers={"User-Agent": user_agent},
        )
    resp.raise_for_status()
    hits = resp.json()
    if not hits:
        return None
    return {"lat": float(hits[0]["lat"]), "lng": float(hits[0]["lon"])}


# сокращения, которые поиск не понимает: «пр. Абылай хана» находится только как «проспект …»
ABBREVIATIONS = [
    (re.compile(r"(^|[\s,])пр-?т?\.?(?=\s)", re.I), r"\1проспект"),
    (re.compile(r"(^|[\s,])ул\.?(?=\s)", re.I), r"\1улица"),
    (re.compile(r"(^|[\s,])мкр-?н?\.?(?=\s)", re.I), r"\1микрорайон"),
    (re.compile(r"(^|[\s,])д\.\s*(?=\d)", re.I), r"\1"),
]


def normalize(text: str) -> str:
    for pattern, repl in ABBREVIATIONS:
        text = pattern.sub(repl, text)
    return re.sub(r"\s+", " ", text).strip()


async def geocode(place: str, area: dict) -> dict | None:
    global _waiting
    text = normalize(place)
    if not text or config.IS_TEST:
        return None
    key = f"{area['lat']},{area['lng']}|{text.lower()}"
    if key in _cache:
        return _cache[key]
    # очередь забита — не ждём минуту, точку потом доищет backfill при запуске
    if _waiting >= MAX_WAITING:
        return None

    # «PlatformA, пр. Абылай хана, 125»: название заведения поиск часто не знает,
    # тогда пробуем то, что после первой запятой — обычно это сам адрес
    variants = [text]
    comma = text.find(",")
    if 0 < comma < len(text) - 1:
        variants.append(text[comma + 1 :].strip())

    point = None
    failed = False
    _waiting += 1
    try:
        async with _lock:
            for variant in variants:
                started = time.monotonic()
                try:
                    point = await _search(variant, area)
                except Exception:
                    log.exception("geocode failed")
                    failed = True
                await asyncio.sleep(max(0, MIN_GAP - (time.monotonic() - started)))
                if point:
                    break
    finally:
        _waiting -= 1

    # «не нашли» запоминаем, а «сервис упал» — нет, иначе адрес так и не найдётся
    if not failed or point:
        if len(_cache) > 2000:
            _cache.clear()
        _cache[key] = point
    return point
