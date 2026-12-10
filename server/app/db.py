import asyncio
import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import asyncpg

from app import config

pool: asyncpg.Pool | None = None

UniqueViolation = asyncpg.UniqueViolationError
BadText = asyncpg.CharacterNotInRepertoireError

# в строке подключения от Neon бывают параметры только для libpq (channel_binding), а в старых .env — schema=.
# asyncpg принял бы их за настройки сервера и не подключился
_SKIP_PARAMS = {"schema", "channel_binding", "connection_limit", "pool_timeout", "pgbouncer"}


def clean_url(url: str) -> str:
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query) if k not in _SKIP_PARAMS]
    return urlunsplit(parts._replace(query=urlencode(query)))


def now() -> datetime:
    return datetime.now(UTC)


# Колонки TIMESTAMP(3) в базе — без часового пояса, всё хранится в UTC.
# Отдаём наружу datetime с UTC, чтобы в JSON дата уходила с +00:00
def _decode_ts(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=UTC)


def _encode_ts(value: datetime) -> str:
    if value.tzinfo is not None:
        value = value.astimezone(UTC).replace(tzinfo=None)
    return value.isoformat()


async def _setup(conn: asyncpg.Connection):
    await conn.set_type_codec("json", schema="pg_catalog", encoder=json.dumps, decoder=json.loads)
    await conn.set_type_codec("timestamp", schema="pg_catalog", encoder=_encode_ts, decoder=_decode_ts)


async def connect(url: str | None = None) -> asyncpg.Connection:
    conn = await asyncpg.connect(clean_url(url or config.DATABASE_URL), server_settings={"timezone": "UTC"})
    await _setup(conn)
    return conn


async def open_pool():
    global pool
    pool = await asyncpg.create_pool(
        clean_url(config.DATABASE_URL),
        min_size=1,
        max_size=10,
        init=_setup,
        server_settings={"timezone": "UTC"},
        # зависший запрос не должен навсегда занять соединение из пула
        command_timeout=30,
    )


async def close_pool():
    if pool:
        await pool.close()


async def fetch(sql: str, *args) -> list[dict]:
    rows = await pool.fetch(sql, *args)
    return [dict(r) for r in rows]


async def fetchrow(sql: str, *args) -> dict | None:
    row = await pool.fetchrow(sql, *args)
    return dict(row) if row else None


async def fetchval(sql: str, *args):
    return await pool.fetchval(sql, *args)


async def execute(sql: str, *args) -> int:
    status = await pool.execute(sql, *args)
    return int(status.split()[-1]) if status[-1].isdigit() else 0


@asynccontextmanager
async def transaction(isolation: str = "read_committed"):
    async with pool.acquire() as conn:
        async with conn.transaction(isolation=isolation):
            yield conn


# serializable-транзакция не смогла завершиться из-за параллельной записи
WriteConflict = (asyncpg.SerializationError, asyncpg.DeadlockDetectedError)


async def serializable(work, attempts: int = 3):
    """work(conn) в serializable-транзакции. Postgres откатывает одну из параллельных транзакций,
    и это нормально — её надо просто повторить. После последней попытки WriteConflict летит наружу."""
    for attempt in range(attempts):
        try:
            async with transaction("serializable") as conn:
                return await work(conn)
        except WriteConflict:
            if attempt == attempts - 1:
                raise
            await asyncio.sleep(0.05 * (attempt + 1))


def like_pattern(text: str) -> str:
    # % и _ в LIKE — шаблоны, экранируем их, чтобы искались как обычные символы
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"
