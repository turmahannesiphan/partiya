import asyncio
import hashlib
import secrets
from datetime import timedelta

import bcrypt
from fastapi import Response

from app import config, db

SESSION_COOKIE = "sid"

# Если юзера нет, всё равно гоняем bcrypt — иначе по времени ответа
# можно понять, какие логины существуют
_dummy_hash = bcrypt.hashpw(b"timing-safe-dummy-password", bcrypt.gensalt(config.BCRYPT_ROUNDS))


# bcrypt считает долго и блокирует поток, поэтому уносим его в отдельный
async def hash_password(password: str) -> str:
    hashed = await asyncio.to_thread(bcrypt.hashpw, password.encode(), bcrypt.gensalt(config.BCRYPT_ROUNDS))
    return hashed.decode()


async def verify_password(password: str, hashed: str | None) -> bool:
    raw = password.encode()
    # bcrypt 5 падает на паролях длиннее 72 байт, а такой пароль у нас и не мог быть сохранён.
    # Хеш всё равно считаем — по времени ответа не должно быть видно, что пароль отбросили
    if not hashed or len(raw) > 72:
        await asyncio.to_thread(bcrypt.checkpw, raw[:72], _dummy_hash)
        return False
    return await asyncio.to_thread(bcrypt.checkpw, raw, hashed.encode())


# в базе только sha256 от токена, сам токен живёт в httpOnly cookie
def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    await db.execute(
        'INSERT INTO "Session" ("tokenHash", "userId", "expiresAt") VALUES ($1, $2, $3)',
        _hash_token(token),
        user_id,
        db.now() + timedelta(days=config.SESSION_TTL_DAYS),
    )
    return token


async def find_session(token: str | None) -> dict | None:
    if not token:
        return None
    session = await db.fetchrow(
        """
        SELECT s.id, s."userId", s."expiresAt", u.username, u.role, u."blockedAt"
        FROM "Session" s
        JOIN "User" u ON u.id = s."userId"
        WHERE s."tokenHash" = $1
        """,
        _hash_token(token),
    )
    if not session:
        return None
    # сессии при блокировке удаляет admin.set_blocked, но если blockedAt поставили руками в базе — тоже не пускаем
    if session["blockedAt"]:
        return None
    if session["expiresAt"] < db.now():
        await db.execute('DELETE FROM "Session" WHERE id = $1', session["id"])
        return None
    return session


async def delete_session(session_id: int):
    await db.execute('DELETE FROM "Session" WHERE id = $1', session_id)


# id возвращаем, чтобы потом отцепить сокеты этих сессий
async def delete_other_sessions(user_id: int, keep_id: int) -> list[int]:
    rows = await db.fetch(
        'DELETE FROM "Session" WHERE "userId" = $1 AND id <> $2 RETURNING id',
        user_id,
        keep_id,
    )
    return [r["id"] for r in rows]


# процедура из миграции sql_features
async def delete_expired_sessions():
    await db.execute("CALL delete_expired_sessions()")


def set_session_cookie(response: Response, token: str):
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=config.SESSION_TTL_DAYS * 24 * 60 * 60,
        httponly=True,
        samesite="lax",
        secure=config.IS_PROD,
        path="/",
    )


def clear_session_cookie(response: Response):
    response.delete_cookie(SESSION_COOKIE, httponly=True, samesite="lax", secure=config.IS_PROD, path="/")
