import asyncio
import itertools
import os
import threading
import time
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import socketio

from app import db

BASE = ""  # выставляет conftest, когда поднимет сервер
ORIGIN = "http://localhost:5173"
_counter = itertools.count(1)


def api(method: str, path: str, cookie: str | None = None, **kwargs) -> httpx.Response:
    # без общего Client: у него свой cookie-jar, а нам нужно явно решать, от чьего имени запрос
    headers = kwargs.pop("headers", {})
    if cookie:
        headers["cookie"] = cookie
    return httpx.request(method, BASE + path, headers=headers, timeout=15, **kwargs)


def register(prefix: str = "user") -> SimpleNamespace:
    username = f"{prefix}_{int(time.time() * 1000) % 100000}_{next(_counter)}"
    resp = api(
        "POST",
        "/api/auth/register",
        json={
            "email": f"{username}@test.local",
            "username": username,
            "password": "secret123",
            "passwordConfirm": "secret123",
        },
    )
    assert resp.status_code == 201, resp.text
    cookie = resp.headers["set-cookie"].split(";")[0]
    user = resp.json()["user"]
    return SimpleNamespace(id=user["id"], username=user["username"], cookie=cookie)


def sql(query: str, *args) -> list[dict]:
    """Запрос прямо в тестовую базу — для подготовки данных и проверок."""

    async def run():
        conn = await db.connect(os.environ["DATABASE_URL"])
        try:
            return [dict(r) for r in await conn.fetch(query, *args)]
        finally:
            await conn.close()

    return asyncio.run(run())


def new_city(name: str = "Тестоград", lat: float = 0, lng: float = 0) -> dict:
    return sql(
        'INSERT INTO "City" (name, lat, lng) VALUES ($1, $2, $3) RETURNING *', f"{name} {uuid.uuid4()}", lat, lng
    )[0]


def set_city(cookie: str, city_id: int):
    assert api("PATCH", "/api/me/city", cookie, json={"cityId": city_id}).status_code == 200


def set_role(user_id: int, role: str):
    sql('UPDATE "User" SET role = $2 WHERE id = $1', user_id, role)


def tomorrow() -> str:
    return (datetime.now(UTC) + timedelta(days=1)).isoformat()


class Sock:
    """Тестовый клиент Socket.IO: запоминает все пришедшие события, чтобы их можно было подождать."""

    def __init__(self, cookie: str, origin: str = ORIGIN):
        # Origin задаём через опции websocket-client: иначе он добавит свой и заголовков станет два
        self.client = socketio.Client(reconnection=False, websocket_extra_options={"origin": origin})
        self.received: list[tuple[str, object]] = []
        self.cond = threading.Condition()
        self.disconnected = threading.Event()
        self.client.on("*", self._on_any)
        self.client.on("disconnect", lambda *args: self.disconnected.set())
        self.client.connect(
            BASE,
            headers={"cookie": cookie},
            transports=["websocket"],
            wait_timeout=5,
        )
        self.wait("ready")

    def _on_any(self, event, data=None):
        with self.cond:
            self.received.append((event, data))
            self.cond.notify_all()

    def wait(self, event: str, check=lambda data: True, timeout: float = 5):
        deadline = time.monotonic() + timeout
        with self.cond:
            while True:
                for i, (name, data) in enumerate(self.received):
                    if name == event and check(data):
                        del self.received[i]
                        return data
                left = deadline - time.monotonic()
                if left <= 0:
                    raise TimeoutError(f"не дождались события {event}")
                self.cond.wait(left)

    def call(self, event: str, data=None):
        return self.client.call(event, data, timeout=5)

    def send(self, conversation_id: int, body: str, client_id: str | None = None, reply_to: int | None = None):
        payload = {"conversationId": conversation_id, "body": body, "clientId": client_id or str(uuid.uuid4())}
        if reply_to:
            payload["replyToId"] = reply_to
        return self.call("message:send", payload)

    def close(self):
        self.client.disconnect()


class Sockets:
    """Открывает сокеты и закрывает их после теста."""

    def __init__(self):
        self.opened: list[Sock] = []

    def open(self, cookie: str, origin: str = ORIGIN) -> Sock:
        s = Sock(cookie, origin)
        self.opened.append(s)
        return s

    def close_all(self):
        for s in self.opened:
            s.close()
        self.opened.clear()
