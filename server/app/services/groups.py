from app import db, realtime
from app.errors import bad_request, conflict, forbidden, not_found
from app.services.chat import delete_conversation, post_system_message, remove_member
from app.services.xp import award_xp

# $1 — кто смотрит
GROUP_SELECT = """
    SELECT
        gr.id, gr.name, gr.description, gr."conversationId", gr."ownerId",
        json_build_object('id', o.id, 'username', o.username) AS owner,
        CASE WHEN c.id IS NULL THEN NULL ELSE json_build_object('id', c.id, 'name', c.name) END AS city,
        (SELECT count(*) FROM "ConversationMember" cm WHERE cm."conversationId" = gr."conversationId")::int
            AS "membersCount",
        EXISTS (
            SELECT 1 FROM "ConversationMember" cm
            WHERE cm."conversationId" = gr."conversationId" AND cm."userId" = $1
        ) AS joined
    FROM "Group" gr
    JOIN "User" o ON o.id = gr."ownerId"
    LEFT JOIN "City" c ON c.id = gr."cityId"
"""


def to_group(row: dict) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "owner": row["owner"],
        "city": row["city"],
        "membersCount": row["membersCount"],
        "joined": row["joined"],
        "conversationId": row["conversationId"],
    }


# Название для поиска: без регистра и с ё = е — так пишут почти все
def search_key(text: str) -> str:
    return text.lower().replace("ё", "е")


async def list_groups(user_id: int, city_id: int | None, query: str | None) -> list[dict]:
    pattern = db.like_pattern(search_key(query)) if query else None
    rows = await db.fetch(
        GROUP_SELECT
        + """
        WHERE ($2::int IS NULL OR gr."cityId" = $2)
          AND ($3::text IS NULL OR gr."searchName" LIKE $3)
        ORDER BY gr."createdAt" DESC
        LIMIT 100
        """,
        user_id,
        city_id,
        pattern,
    )
    return [to_group(r) for r in rows]


async def get_group(user_id: int, group_id: int) -> dict:
    row = await db.fetchrow(GROUP_SELECT + " WHERE gr.id = $2", user_id, group_id)
    if not row:
        raise not_found("Группа не найдена")
    return to_group(row)


async def create_group(user_id: int, name: str, description: str) -> dict:
    city_id = await db.fetchval('SELECT "cityId" FROM "User" WHERE id = $1', user_id)

    async with db.transaction() as conn:
        conversation_id = await conn.fetchval("INSERT INTO \"Conversation\" (type) VALUES ('group') RETURNING id")
        await conn.execute(
            'INSERT INTO "ConversationMember" ("conversationId", "userId", role) VALUES ($1, $2, \'owner\')',
            conversation_id,
            user_id,
        )
        group_id = await conn.fetchval(
            """
            INSERT INTO "Group" (name, "searchName", description, "cityId", "ownerId", "conversationId")
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING id
            """,
            name,
            search_key(name),
            description,
            city_id,
            user_id,
            conversation_id,
        )

    await realtime.join_conversation([user_id], conversation_id)
    await award_xp(user_id, "createGroup", group_id)
    return await get_group(user_id, group_id)


async def _find_group(group_id: int) -> dict:
    group = await db.fetchrow('SELECT * FROM "Group" WHERE id = $1', group_id)
    if not group:
        raise not_found("Группа не найдена")
    return group


async def join_group(user_id: int, username: str, group_id: int) -> dict:
    group = await _find_group(group_id)

    # Без предварительной проверки: при двойном клике два запроса прошли бы её оба,
    # поэтому полагаемся на первичный ключ участника
    try:
        await db.execute(
            'INSERT INTO "ConversationMember" ("conversationId", "userId") VALUES ($1, $2)',
            group["conversationId"],
            user_id,
        )
    except db.UniqueViolation:
        raise conflict("Ты уже в группе") from None

    await realtime.join_conversation([user_id], group["conversationId"])
    await award_xp(user_id, "joinGroup", group_id)
    await post_system_message(group["conversationId"], f"{username} теперь в группе")
    return await get_group(user_id, group_id)


async def leave_group(user_id: int, username: str, group_id: int) -> dict:
    group = await _find_group(group_id)
    if group["ownerId"] == user_id:
        raise bad_request("Создатель не может покинуть группу")

    left = await remove_member(user_id, group["conversationId"], f"{username} покидает группу")
    if not left:
        raise bad_request("Ты не состоишь в группе")
    return await get_group(user_id, group_id)


async def delete_own_group(user_id: int, group_id: int):
    group = await _find_group(group_id)
    if group["ownerId"] != user_id:
        raise forbidden("Удалить группу может только создатель")
    await delete_conversation(group["conversationId"])
