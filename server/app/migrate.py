"""Накатывает SQL-миграции из папки migrations и заполняет справочники.

Запуск: uv run python -m app.migrate
"""

import asyncio
from pathlib import Path

from app import db

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"

# Только справочники: города и интересы. Пользователей, игр и площадок
# сид не создаёт — площадки нужно заводить настоящие, а не выдуманные
CITIES = [
    ("Алматы", 43.2389, 76.8897),
    ("Астана", 51.1694, 71.4491),
    ("Шымкент", 42.3417, 69.5901),
]

INTERESTS = [
    ("strategy", "Стратегии"),
    ("euro", "Евроигры"),
    ("party", "Пати-игры"),
    ("coop", "Кооперативы"),
    ("rpg", "Ролевые (D&D и др.)"),
    ("wargame", "Варгеймы"),
    ("cards", "Карточные"),
    ("deckbuilding", "Декбилдинги"),
    ("abstract", "Абстрактные"),
    ("detective", "Детективы"),
    ("miniatures", "Миниатюры"),
    ("family", "Семейные"),
    ("legacy", "Легаси-кампании"),
    ("chess", "Шахматы и го"),
]


async def migrate(conn):
    await conn.execute(
        """
        CREATE TABLE IF NOT EXISTS "_migrations" (
            name TEXT PRIMARY KEY,
            "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    # Раньше миграции накатывал Prisma. Если база досталась от него — переносим его список,
    # чтобы не выполнить те же CREATE TABLE второй раз
    if await conn.fetchval("SELECT to_regclass('_prisma_migrations') IS NOT NULL"):
        await conn.execute(
            """
            INSERT INTO "_migrations" (name)
            SELECT migration_name FROM "_prisma_migrations"
            WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
            ON CONFLICT DO NOTHING
            """
        )

    done = {r["name"] for r in await conn.fetch('SELECT name FROM "_migrations"')}
    for path in sorted(MIGRATIONS.glob("*.sql")):
        if path.stem in done:
            continue
        # миграция и запись о ней — в одной транзакции: упала посередине — не применилась совсем
        async with conn.transaction():
            await conn.execute(path.read_text(encoding="utf-8"))
            await conn.execute('INSERT INTO "_migrations" (name) VALUES ($1)', path.stem)
        print(f"применена миграция {path.stem}")


async def seed(conn):
    await conn.executemany(
        """
        INSERT INTO "City" (name, lat, lng) VALUES ($1, $2, $3)
        ON CONFLICT (name) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng
        """,
        CITIES,
    )
    await conn.executemany(
        'INSERT INTO "Interest" (slug, name) VALUES ($1, $2) ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name',
        INTERESTS,
    )
    print(f"сид готов: {len(CITIES)} города, {len(INTERESTS)} интересов")


async def main():
    conn = await db.connect()
    try:
        await migrate(conn)
        await seed(conn)
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(main())
