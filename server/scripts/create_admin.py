"""Создаёт администратора из ADMIN_USERNAME / ADMIN_EMAIL / ADMIN_PASSWORD в server/.env.

Если такой ник уже есть — делает его админом и меняет пароль. Запуск:
    uv run python -m scripts.create_admin

С --if-missing (так зовёт сервер при старте на хостинге) только создаёт админа, если его ещё нет,
а без переменных молча выходит — иначе каждый перезапуск выкидывал бы админа из сессий.
"""

import asyncio
import os
import sys

from pydantic_core import PydanticCustomError

from app import db
from app.security import hash_password
from app.validation import check_email, check_password, check_username


async def main(if_missing: bool):
    if if_missing and not os.getenv("ADMIN_USERNAME"):
        return

    try:
        # служебные ники (admin и т.п.) при регистрации запрещены, а здесь можно
        username = check_username(os.getenv("ADMIN_USERNAME", ""), allow_reserved=True)
    except PydanticCustomError as err:
        sys.exit(f"ADMIN_USERNAME: {err}")

    conn = await db.connect()
    try:
        # админ уже есть — дальше не смотрим: пароль из переменных после первого запуска обычно удаляют,
        # и падать из-за этого при каждом старте сервера нельзя
        if if_missing and await conn.fetchval('SELECT 1 FROM "User" WHERE username = $1', username):
            return

        try:
            email = check_email(os.getenv("ADMIN_EMAIL", ""))
            password = check_password(os.getenv("ADMIN_PASSWORD", ""))
        except PydanticCustomError as err:
            sys.exit(f"Заполни ADMIN_EMAIL и ADMIN_PASSWORD: {err}")

        owner = await conn.fetchval('SELECT username FROM "User" WHERE email = $1', email)
        if owner and owner != username:
            sys.exit(f"Email {email} уже занят пользователем {owner}")

        password_hash = await hash_password(password)
        user_id = await conn.fetchval(
            """
            INSERT INTO "User" (username, email, "passwordHash", role, "onboardingStep")
            VALUES ($1, $2, $3, 'admin', 'done')
            ON CONFLICT (username) DO UPDATE
                SET email = EXCLUDED.email, "passwordHash" = EXCLUDED."passwordHash", role = 'admin', "blockedAt" = NULL
            RETURNING id
            """,
            username,
            email,
            password_hash,
        )
        # пароль сменился — старые сессии больше не годятся
        await conn.execute('DELETE FROM "Session" WHERE "userId" = $1', user_id)
    finally:
        await conn.close()

    print(f"Готово: {username} — администратор. Вход: {username} или {email} и пароль из .env")
    print("Пароль больше не нужен в .env — его можно оттуда удалить.")


if __name__ == "__main__":
    asyncio.run(main("--if-missing" in sys.argv))
