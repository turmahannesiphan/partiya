from app import db
from app.errors import bad_request, not_found

# Условие для выборок пользователей (u — таблица User): прячем тех, кого я заблокировал,
# и тех, кто заблокировал меня. $1 — id того, кто смотрит
NOT_BLOCKED = """
    NOT EXISTS (
        SELECT 1 FROM "UserBlock" b
        WHERE (b."blockerId" = $1 AND b."blockedId" = u.id)
           OR (b."blockerId" = u.id AND b."blockedId" = $1)
    )
"""


async def block_between(user_id: int, peer_id: int) -> str | None:
    """'me' — я заблокировал собеседника, 'peer' — он меня, None — блокировок нет."""
    rows = await db.fetch(
        """
        SELECT "blockerId" FROM "UserBlock"
        WHERE ("blockerId" = $1 AND "blockedId" = $2) OR ("blockerId" = $2 AND "blockedId" = $1)
        """,
        user_id,
        peer_id,
    )
    if any(r["blockerId"] == user_id for r in rows):
        return "me"
    return "peer" if rows else None


async def block_user(user_id: int, target_id: int):
    if user_id == target_id:
        raise bad_request("Нельзя заблокировать себя")
    if not await db.fetchval('SELECT 1 FROM "User" WHERE id = $1', target_id):
        raise not_found("Пользователь не найден")
    await db.execute(
        'INSERT INTO "UserBlock" ("blockerId", "blockedId") VALUES ($1, $2) ON CONFLICT DO NOTHING',
        user_id,
        target_id,
    )


async def unblock_user(user_id: int, target_id: int):
    await db.execute('DELETE FROM "UserBlock" WHERE "blockerId" = $1 AND "blockedId" = $2', user_id, target_id)
