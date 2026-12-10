import time

from app import config
from app.errors import HttpError


class RateLimit:
    """Фиксированное окно на ключ (IP, пользователь). Всё в памяти процесса — у нас он один."""

    def __init__(self, limit: int, window: int, message: str):
        # в тестах лимиты почти выключены, иначе соседние тесты упираются друг в друга
        self.limit = 1000 if config.IS_TEST else limit
        self.window = window
        self.message = message
        self.hits: dict[str, list] = {}  # ключ -> [сколько, когда окно сбросится]
        self.next_cleanup = 0.0

    def hit(self, key: str) -> bool:
        now = time.monotonic()
        # старые ключи выкидываем не чаще раза за окно, иначе при большом словаре чистили бы на каждом запросе
        if len(self.hits) > 10_000 and now >= self.next_cleanup:
            self.hits = {k: v for k, v in self.hits.items() if v[1] > now}
            self.next_cleanup = now + self.window

        entry = self.hits.get(key)
        if entry is None or entry[1] <= now:
            self.hits[key] = [1, now + self.window]
            return True
        entry[0] += 1
        return entry[0] <= self.limit

    def undo(self, key: str):
        # для лимитов, где считаем только неудачные попытки
        entry = self.hits.get(key)
        if entry and entry[0] > 0:
            entry[0] -= 1

    def check(self, key: str):
        if not self.hit(key):
            raise HttpError(429, self.message)


class SlidingWindow:
    """Скользящее окно на один сокет: не больше limit событий за window секунд."""

    def __init__(self, limit: int, window: float):
        self.limit = limit
        self.window = window
        self.times: list[float] = []

    def allow(self) -> bool:
        now = time.monotonic()
        self.times = [t for t in self.times if now - t < self.window]
        if len(self.times) >= self.limit:
            return False
        self.times.append(now)
        return True


def client_ip(forwarded_for: str | None, remote: str | None) -> str:
    # каждый прокси дописывает в X-Forwarded-For адрес, от которого получил запрос.
    # Верим только последним TRUST_PROXY записям — то, что левее, мог написать сам клиент
    chain = [p.strip() for p in (forwarded_for or "").split(",") if p.strip()]
    chain.append(remote or "")
    return chain[max(0, len(chain) - 1 - config.TRUST_PROXY)]


MINUTE = 60
MIN15 = 15 * 60
HOUR = 60 * 60

# Общий потолок на всё API — от скриптов, которые долбят списки и поиск.
# Живой человек со всеми аватарками на странице не набирает и сотни в минуту
api_ip_limit = RateLimit(600, MINUTE, "Слишком много запросов, подожди минуту")
api_user_limit = RateLimit(300, MINUTE, "Слишком много запросов, подожди минуту")

# Создание игр и групп — по пользователю, а не по IP: за одним NAT может сидеть целый клуб
create_limit = RateLimit(10, HOUR, "Слишком много новых игр и групп за час, попробуй позже")
# иначе скрипт перебором id откроет пустую личку с каждым или завалит модерацию жалобами
direct_limit = RateLimit(30, HOUR, "Слишком много новых диалогов за час, попробуй позже")
report_limit = RateLimit(20, HOUR, "Слишком много жалоб за час, попробуй позже")
