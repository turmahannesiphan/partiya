import asyncio
import os
import socket
import threading
import time

import pytest

# отдельная база для тестов, чтобы прогон не трогал данные разработки
TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "postgresql://partiya@localhost:5432/partiya_test")

# до импорта app: config читает переменные один раз при загрузке
os.environ["APP_ENV"] = "test"
os.environ["DATABASE_URL"] = TEST_DATABASE_URL
os.environ["BCRYPT_ROUNDS"] = "4"

import uvicorn  # noqa: E402

from app import db  # noqa: E402
from app.migrate import migrate  # noqa: E402
from tests import helpers  # noqa: E402


async def reset_database():
    # каждый прогон — с чистой базы и через те же миграции, что и прод
    conn = await db.connect(TEST_DATABASE_URL)
    try:
        await conn.execute("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;")
        await migrate(conn)
    finally:
        await conn.close()


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="session", autouse=True)
def server():
    asyncio.run(reset_database())

    port = free_port()
    # proxy_headers=False: X-Forwarded-For разбирает наш код по TRUST_PROXY, а не uvicorn
    config = uvicorn.Config("app.main:asgi", host="127.0.0.1", port=port, log_level="warning", proxy_headers=False)
    srv = uvicorn.Server(config)
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    for _ in range(100):
        if srv.started:
            break
        time.sleep(0.05)
    else:
        raise RuntimeError("сервер не поднялся")

    helpers.BASE = f"http://127.0.0.1:{port}"
    yield helpers.BASE
    srv.should_exit = True
    thread.join(timeout=5)


@pytest.fixture
def sockets():
    opened = helpers.Sockets()
    yield opened
    opened.close_all()
