from datetime import timedelta

from app import db
from app.levels import XP_DAILY_LIMITS, XP_REWARDS


async def award_xp(user_id: int, reason: str, ref_id: int = 0):
    limit = XP_DAILY_LIMITS.get(reason)
    amount = XP_REWARDS[reason]

    # проверка лимита и запись в одной транзакции, чтобы параллельные запросы не проскочили лимит
    async def write(conn):
        if limit is not None:
            today = await conn.fetchval(
                'SELECT count(*) FROM "XpEvent" WHERE "userId" = $1 AND reason = $2 AND "createdAt" >= $3',
                user_id,
                reason,
                db.now() - timedelta(days=1),
            )
            if today >= limit:
                return
        # уникальный ключ (userId, reason, refId) не даёт получить опыт за одно и то же дважды
        await conn.execute(
            'INSERT INTO "XpEvent" ("userId", reason, "refId", amount) VALUES ($1, $2, $3, $4)',
            user_id,
            reason,
            ref_id,
            amount,
        )
        await conn.execute('UPDATE "User" SET xp = xp + $2 WHERE id = $1', user_id, amount)

    try:
        await db.serializable(write)
    except (db.UniqueViolation, *db.WriteConflict):
        # опыт — приятный бонус: не начислили после трёх попыток — основное действие всё равно прошло
        pass
