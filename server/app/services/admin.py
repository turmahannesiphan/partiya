from app import db, realtime
from app.errors import bad_request, not_found
from app.levels import level_info
from app.services.chat import delete_conversation

USER_FIELDS = 'id, username, email, role, xp, "blockedAt", "createdAt", "lastSeenAt"'


def to_admin_user(row: dict) -> dict:
    return {
        "id": row["id"],
        "username": row["username"],
        "email": row["email"],
        "role": row["role"],
        "level": level_info(row["xp"], row["role"]),
        "blockedAt": row["blockedAt"],
        "createdAt": row["createdAt"],
        "lastSeenAt": row["lastSeenAt"],
    }


# В отличие от обычного поиска — с заблокированными и с email
async def list_users(query: str | None) -> list[dict]:
    if not query:
        rows = await db.fetch(f'SELECT {USER_FIELDS} FROM "User" ORDER BY "createdAt" DESC LIMIT 100')
    else:
        rows = await db.fetch(
            f"""
            SELECT {USER_FIELDS} FROM "User"
            WHERE username LIKE $1 OR email LIKE $1
            ORDER BY "createdAt" DESC
            LIMIT 100
            """,
            db.like_pattern(query.lower()),
        )
    return [to_admin_user(r) for r in rows]


async def _find_target(admin_id: int, user_id: int):
    if admin_id == user_id:
        raise bad_request("Это ты сам")
    role = await db.fetchval('SELECT role FROM "User" WHERE id = $1', user_id)
    if role is None:
        raise not_found("Пользователь не найден")
    if role == "admin":
        raise bad_request("Администратора изменить нельзя")


async def set_blocked(admin_id: int, user_id: int, blocked: bool) -> dict:
    await _find_target(admin_id, user_id)
    row = await db.fetchrow(
        f'UPDATE "User" SET "blockedAt" = $2 WHERE id = $1 RETURNING {USER_FIELDS}',
        user_id,
        db.now() if blocked else None,
    )
    if blocked:
        # выкидываем со всех устройств сразу, а не когда истечёт cookie
        await db.execute('DELETE FROM "Session" WHERE "userId" = $1', user_id)
        await realtime.disconnect_user(user_id)
    return to_admin_user(row)


async def set_role(admin_id: int, user_id: int, role: str) -> dict:
    await _find_target(admin_id, user_id)
    row = await db.fetchrow(f'UPDATE "User" SET role = $2 WHERE id = $1 RETURNING {USER_FIELDS}', user_id, role)
    return to_admin_user(row)


async def list_all_games() -> list[dict]:
    return await db.fetch(
        """
        SELECT
            g.id, g.title, g."startsAt", g."maxPlayers", g."conversationId",
            json_build_object('id', h.id, 'username', h.username) AS host,
            json_build_object('id', c.id, 'name', c.name) AS city,
            (SELECT count(*) FROM "ConversationMember" cm WHERE cm."conversationId" = g."conversationId")::int
                AS "playersCount"
        FROM "Game" g
        JOIN "User" h ON h.id = g."hostId"
        JOIN "City" c ON c.id = g."cityId"
        ORDER BY g."startsAt" DESC
        LIMIT 200
        """
    )


async def list_all_groups() -> list[dict]:
    return await db.fetch(
        """
        SELECT
            gr.id, gr.name, gr."createdAt", gr."conversationId",
            json_build_object('id', o.id, 'username', o.username) AS owner,
            CASE WHEN c.id IS NULL THEN NULL ELSE json_build_object('id', c.id, 'name', c.name) END AS city,
            (SELECT count(*) FROM "ConversationMember" cm WHERE cm."conversationId" = gr."conversationId")::int
                AS "membersCount"
        FROM "Group" gr
        JOIN "User" o ON o.id = gr."ownerId"
        LEFT JOIN "City" c ON c.id = gr."cityId"
        ORDER BY gr."createdAt" DESC
        LIMIT 200
        """
    )


async def delete_game(game_id: int):
    conversation_id = await db.fetchval('SELECT "conversationId" FROM "Game" WHERE id = $1', game_id)
    if not conversation_id:
        raise not_found("Игра не найдена")
    await delete_conversation(conversation_id)


async def delete_group(group_id: int):
    conversation_id = await db.fetchval('SELECT "conversationId" FROM "Group" WHERE id = $1', group_id)
    if not conversation_id:
        raise not_found("Группа не найдена")
    await delete_conversation(conversation_id)


LOCATION_SELECT = """
    SELECT l.*, json_build_object('id', c.id, 'name', c.name) AS city
    FROM "Location" l JOIN "City" c ON c.id = l."cityId"
"""


async def list_locations(city_id: int | None) -> list[dict]:
    return await db.fetch(
        LOCATION_SELECT + ' WHERE ($1::int IS NULL OR l."cityId" = $1) ORDER BY l."cityId", l.name',
        city_id,
    )


async def _assert_city(city_id: int):
    if not await db.fetchval('SELECT 1 FROM "City" WHERE id = $1', city_id):
        raise bad_request("Такого города нет", {"cityId": "Выбери город"})


async def create_location(data) -> dict:
    await _assert_city(data.cityId)
    location_id = await db.fetchval(
        """
        INSERT INTO "Location" (name, address, kind, description, lat, lng, recommended, "cityId")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id
        """,
        data.name,
        data.address,
        data.kind,
        data.description,
        data.lat,
        data.lng,
        data.recommended,
        data.cityId,
    )
    return await db.fetchrow(LOCATION_SELECT + " WHERE l.id = $1", location_id)


async def update_location(location_id: int, data) -> dict:
    await _assert_city(data.cityId)
    updated = await db.execute(
        """
        UPDATE "Location" SET
            name = $2, address = $3, kind = $4, description = $5, lat = $6, lng = $7, recommended = $8, "cityId" = $9
        WHERE id = $1
        """,
        location_id,
        data.name,
        data.address,
        data.kind,
        data.description,
        data.lat,
        data.lng,
        data.recommended,
        data.cityId,
    )
    if not updated:
        raise not_found("Площадка не найдена")
    return await db.fetchrow(LOCATION_SELECT + " WHERE l.id = $1", location_id)


# игры на этой площадке не удаляются — у них просто пропадает место (ON DELETE SET NULL)
async def delete_location(location_id: int):
    deleted = await db.execute('DELETE FROM "Location" WHERE id = $1', location_id)
    if not deleted:
        raise not_found("Площадка не найдена")
