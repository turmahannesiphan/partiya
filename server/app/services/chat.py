from app import db, realtime
from app.errors import bad_request, conflict, forbidden, not_found
from app.levels import is_staff, level_info
from app.services.blocks import block_between

MAX_MESSAGE_LENGTH = 2000
PAGE_SIZE = 50
REACTIONS = ["👍", "❤️", "😂", "🎲", "🔥", "😮"]

# Сообщение вместе с автором, сообщением, на которое ответили, и реакциями.
# К этому запросу дописываем WHERE / ORDER BY / LIMIT
MESSAGE_SELECT = """
    SELECT
        m.id, m."conversationId", m.body, m.kind, m."clientId", m."createdAt", m."deletedAt",
        CASE WHEN s.id IS NULL THEN NULL
             ELSE json_build_object('id', s.id, 'username', s.username) END AS sender,
        CASE WHEN r.id IS NULL THEN NULL
             ELSE json_build_object(
                'id', r.id,
                'body', r.body,
                'deleted', r."deletedAt" IS NOT NULL,
                'sender', CASE WHEN rs.id IS NULL THEN NULL ELSE json_build_object('username', rs.username) END
             ) END AS "replyTo",
        COALESCE(
            (SELECT json_agg(json_build_object('emoji', x.emoji, 'userId', x."userId") ORDER BY x."createdAt")
             FROM "Reaction" x WHERE x."messageId" = m.id),
            '[]'
        ) AS reactions
    FROM "Message" m
    LEFT JOIN "User" s ON s.id = m."senderId"
    LEFT JOIN "Message" r ON r.id = m."replyToId"
    LEFT JOIN "User" rs ON rs.id = r."senderId"
"""


def group_reactions(rows: list[dict]) -> list[dict]:
    by_emoji: dict[str, list[int]] = {}
    for r in rows:
        by_emoji.setdefault(r["emoji"], []).append(r["userId"])
    return [{"emoji": emoji, "userIds": ids} for emoji, ids in by_emoji.items()]


def to_message(row: dict) -> dict:
    reply = row["replyTo"]
    if reply and reply["deleted"]:
        reply["body"] = ""
    return {
        "id": row["id"],
        "conversationId": row["conversationId"],
        "body": "" if row["deletedAt"] else row["body"],
        "kind": row["kind"],
        "clientId": row["clientId"],
        "createdAt": row["createdAt"],
        "deleted": row["deletedAt"] is not None,
        "sender": row["sender"],
        "replyTo": reply,
        "reactions": group_reactions(row["reactions"]),
    }


async def get_message(message_id: int) -> dict:
    row = await db.fetchrow(MESSAGE_SELECT + " WHERE m.id = $1", message_id)
    return to_message(row)


async def get_membership(user_id: int, conversation_id: int) -> dict | None:
    return await db.fetchrow(
        'SELECT * FROM "ConversationMember" WHERE "conversationId" = $1 AND "userId" = $2',
        conversation_id,
        user_id,
    )


async def assert_member(user_id: int, conversation_id: int) -> dict:
    member = await get_membership(user_id, conversation_id)
    # Не говорим «нет доступа» — так нельзя перебором узнать, какие чаты существуют
    if not member:
        raise not_found("Чат не найден")
    return member


# Читать чат могут участники. Модерация видит ещё чаты групп и игр,
# но не личные переписки — жалоб на них нет, а переписка приватная
async def assert_can_read(user_id: int, role: str, conversation_id: int) -> dict | None:
    member = await get_membership(user_id, conversation_id)
    if member:
        return member
    if is_staff(role):
        kind = await db.fetchval('SELECT type FROM "Conversation" WHERE id = $1', conversation_id)
        if kind and kind != "direct":
            return None
    raise not_found("Чат не найден")


# Выход из чата игры или группы: убрать участника, отцепить его сокеты, сообщить остальным.
# False — пользователь и так не был участником
async def remove_member(user_id: int, conversation_id: int, notice: str) -> bool:
    deleted = await db.execute(
        'DELETE FROM "ConversationMember" WHERE "conversationId" = $1 AND "userId" = $2',
        conversation_id,
        user_id,
    )
    if not deleted:
        return False
    await realtime.leave_conversation(user_id, conversation_id)
    await post_system_message(conversation_id, notice)
    return True


# Игра или группа удаляются каскадом вместе с чатом (ON DELETE CASCADE)
async def delete_conversation(conversation_id: int):
    await db.execute('DELETE FROM "Conversation" WHERE id = $1', conversation_id)
    await realtime.close_conversation(conversation_id)


# Непрочитанные во всех чатах одним запросом — SQL-функция unread_counts из миграции sql_features
async def unread_counts(user_id: int) -> dict[int, int]:
    rows = await db.fetch('SELECT "conversationId", unread FROM unread_counts($1)', user_id)
    return {r["conversationId"]: r["unread"] for r in rows}


async def list_conversations(user_id: int) -> list[dict]:
    # LATERAL-подзапрос достаёт собеседника — только для личных чатов
    rows = await db.fetch(
        """
        SELECT
            c.id, c.type, c."lastMessageAt", cm."lastReadMessageId",
            gr.id AS "groupId", gr.name AS "groupName",
            ga.id AS "gameId", ga.title AS "gameTitle", ga."startsAt" AS "gameStartsAt",
            (SELECT count(*) FROM "ConversationMember" x WHERE x."conversationId" = c.id)::int AS "memberCount",
            (SELECT max(m.id) FROM "Message" m WHERE m."conversationId" = c.id) AS "lastMessageId",
            peer.id AS "peerId", peer.username AS "peerUsername", peer.xp AS "peerXp", peer.role AS "peerRole"
        FROM "ConversationMember" cm
        JOIN "Conversation" c ON c.id = cm."conversationId"
        LEFT JOIN "Group" gr ON gr."conversationId" = c.id
        LEFT JOIN "Game" ga ON ga."conversationId" = c.id
        LEFT JOIN LATERAL (
            SELECT u.id, u.username, u.xp, u.role
            FROM "ConversationMember" o
            JOIN "User" u ON u.id = o."userId"
            WHERE o."conversationId" = c.id AND o."userId" <> $1 AND c.type = 'direct'
            LIMIT 1
        ) peer ON true
        WHERE cm."userId" = $1
        ORDER BY c."lastMessageAt" DESC
        """,
        user_id,
    )

    last_ids = [r["lastMessageId"] for r in rows if r["lastMessageId"]]
    last_rows = await db.fetch(MESSAGE_SELECT + " WHERE m.id = ANY($1::int[])", last_ids)
    last_messages = {r["conversationId"]: to_message(r) for r in last_rows}
    unread = await unread_counts(user_id)

    result = []
    for r in rows:
        peer = None
        if r["peerId"]:
            peer = {
                "id": r["peerId"],
                "username": r["peerUsername"],
                "level": level_info(r["peerXp"], r["peerRole"])["level"],
            }
        result.append(
            {
                "id": r["id"],
                "type": r["type"],
                "title": r["peerUsername"] or r["groupName"] or r["gameTitle"] or "Чат",
                "peer": peer,
                "groupId": r["groupId"],
                "gameId": r["gameId"],
                "gameStartsAt": r["gameStartsAt"],
                "memberCount": r["memberCount"],
                "lastMessage": last_messages.get(r["id"]),
                "lastMessageAt": r["lastMessageAt"],
                "lastReadMessageId": r["lastReadMessageId"],
                "unread": unread.get(r["id"], 0),
            }
        )
    return result


async def get_conversation(user_id: int, role: str, conversation_id: int) -> dict:
    membership = await assert_can_read(user_id, role, conversation_id)

    conv = await db.fetchrow(
        """
        SELECT c.id, c.type,
            gr.id AS "groupId", gr.name AS "groupName", gr.description AS "groupDescription",
            ga.id AS "gameId", ga.title AS "gameTitle", ga."startsAt" AS "gameStartsAt",
            ga."maxPlayers", ga."gameName"
        FROM "Conversation" c
        LEFT JOIN "Group" gr ON gr."conversationId" = c.id
        LEFT JOIN "Game" ga ON ga."conversationId" = c.id
        WHERE c.id = $1
        """,
        conversation_id,
    )
    members = await db.fetch(
        """
        SELECT u.id, u.username, u.xp, u.role AS "userRole", cm.role, cm."lastReadMessageId"
        FROM "ConversationMember" cm
        JOIN "User" u ON u.id = cm."userId"
        WHERE cm."conversationId" = $1
        ORDER BY cm."joinedAt"
        LIMIT 300
        """,
        conversation_id,
    )

    peer = None
    if conv["type"] == "direct":
        peer = next((m for m in members if m["id"] != user_id), None)

    block = None
    if peer and membership:
        block = await block_between(user_id, peer["id"])

    group = None
    if conv["groupId"]:
        group = {"id": conv["groupId"], "name": conv["groupName"], "description": conv["groupDescription"]}
    game = None
    if conv["gameId"]:
        game = {
            "id": conv["gameId"],
            "title": conv["gameTitle"],
            "startsAt": conv["gameStartsAt"],
            "maxPlayers": conv["maxPlayers"],
            "gameName": conv["gameName"],
        }

    return {
        "id": conv["id"],
        "type": conv["type"],
        "block": block,
        "title": (peer and peer["username"]) or conv["groupName"] or conv["gameTitle"] or "Чат",
        # False — модератор смотрит чужой чат: писать в него нельзя
        "isMember": membership is not None,
        "group": group,
        "game": game,
        "members": [
            {
                "id": m["id"],
                "username": m["username"],
                "level": level_info(m["xp"], m["userRole"])["level"],
                "role": m["role"],
                "lastReadMessageId": m["lastReadMessageId"],
            }
            for m in members
        ],
    }


async def get_messages(
    user_id: int,
    role: str,
    conversation_id: int,
    before: int | None = None,
    after: int | None = None,
    limit: int | None = None,
) -> dict:
    await assert_can_read(user_id, role, conversation_id)
    limit = limit or PAGE_SIZE

    # after — догрузка пропущенного после переподключения, идём вперёд
    if after is not None:
        rows = await db.fetch(
            MESSAGE_SELECT + ' WHERE m."conversationId" = $1 AND m.id > $2 ORDER BY m.id LIMIT $3',
            conversation_id,
            after,
            limit + 1,
        )
        return {"messages": [to_message(r) for r in rows[:limit]], "hasMore": len(rows) > limit}

    # берём limit+1, чтобы понять, есть ли что-то ещё раньше
    rows = await db.fetch(
        MESSAGE_SELECT
        + ' WHERE m."conversationId" = $1 AND ($2::int IS NULL OR m.id < $2) ORDER BY m.id DESC LIMIT $3',
        conversation_id,
        before,
        limit + 1,
    )
    messages = [to_message(r) for r in rows[:limit]]
    messages.reverse()
    return {"messages": messages, "hasMore": len(rows) > limit}


async def assert_not_blocked(user_id: int, conversation_id: int):
    peer_id = await db.fetchval(
        """
        SELECT cm."userId"
        FROM "ConversationMember" cm
        JOIN "Conversation" c ON c.id = cm."conversationId"
        WHERE cm."conversationId" = $1 AND cm."userId" <> $2 AND c.type = 'direct'
        LIMIT 1
        """,
        conversation_id,
        user_id,
    )
    if not peer_id:
        return
    block = await block_between(user_id, peer_id)
    if block == "me":
        raise forbidden("Этот игрок у тебя в блоке")
    if block == "peer":
        raise forbidden("Игрок ограничил личные сообщения")


async def _find_by_client_id(user_id: int, client_id: str) -> dict | None:
    row = await db.fetchrow(MESSAGE_SELECT + ' WHERE m."senderId" = $1 AND m."clientId" = $2', user_id, client_id)
    return to_message(row) if row else None


async def send_message(
    user_id: int,
    conversation_id: int,
    body: str,
    client_id: str,
    reply_to_id: int | None = None,
) -> tuple[dict, bool]:
    """Возвращает (сообщение, дубль ли это)."""
    body = body.strip()
    if not body:
        raise bad_request("Пустое сообщение")
    # len в питоне считает символы, а не UTF-16 как в JS: эмодзи — один символ
    if len(body) > MAX_MESSAGE_LENGTH:
        raise bad_request(f"Максимум {MAX_MESSAGE_LENGTH} символов")

    await assert_member(user_id, conversation_id)
    await assert_not_blocked(user_id, conversation_id)
    if reply_to_id:
        target = await db.fetchval('SELECT "conversationId" FROM "Message" WHERE id = $1', reply_to_id)
        if target != conversation_id:
            raise bad_request("Сообщение для ответа не найдено")

    # Клиент мог не получить ack и отправить повторно — отдаём уже сохранённое
    existing = await _find_by_client_id(user_id, client_id)
    if existing:
        return existing, True

    try:
        async with db.transaction() as conn:
            # lastMessageAt у чата обновит триггер message_touch_conversation
            message_id = await conn.fetchval(
                """
                INSERT INTO "Message" ("conversationId", "senderId", body, "clientId", "replyToId")
                VALUES ($1, $2, $3, $4, $5)
                RETURNING id
                """,
                conversation_id,
                user_id,
                body,
                client_id,
                reply_to_id,
            )
            # своё сообщение сразу считаем прочитанным
            await conn.execute(
                """
                UPDATE "ConversationMember" SET "lastReadMessageId" = $3
                WHERE "conversationId" = $1 AND "userId" = $2
                """,
                conversation_id,
                user_id,
                message_id,
            )
    except db.UniqueViolation:
        # две одинаковые отправки прилетели одновременно
        return await _find_by_client_id(user_id, client_id), True

    return await get_message(message_id), False


async def post_system_message(conversation_id: int, body: str):
    message_id = await db.fetchval(
        'INSERT INTO "Message" ("conversationId", body, kind) VALUES ($1, $2, \'system\') RETURNING id',
        conversation_id,
        body,
    )
    await realtime.emit_to_conversation(conversation_id, "message:new", await get_message(message_id))


async def mark_read(user_id: int, conversation_id: int, message_id: int) -> bool:
    # без этой проверки по ответу можно было бы узнать, есть ли сообщение в чужом чате
    await assert_member(user_id, conversation_id)
    exists = await db.fetchval(
        'SELECT 1 FROM "Message" WHERE id = $1 AND "conversationId" = $2',
        message_id,
        conversation_id,
    )
    if not exists:
        raise not_found("Сообщение не найдено")

    # только вперёд: старое событие «прочитано» не должно откатить счётчик
    changed = await db.execute(
        """
        UPDATE "ConversationMember" SET "lastReadMessageId" = $3
        WHERE "conversationId" = $1 AND "userId" = $2 AND "lastReadMessageId" < $3
        """,
        conversation_id,
        user_id,
        message_id,
    )
    return changed > 0


async def open_direct(user_id: int, peer_id: int) -> int:
    if user_id == peer_id:
        raise bad_request("Нельзя написать самому себе")

    peer = await db.fetchrow('SELECT "blockedAt" FROM "User" WHERE id = $1', peer_id)
    if not peer or peer["blockedAt"]:
        raise not_found("Пользователь не найден")
    if await block_between(user_id, peer_id) == "peer":
        raise forbidden("Игрок ограничил личные сообщения")

    # один чат на пару: ключ "меньший_id:больший_id" уникален
    direct_key = f"{min(user_id, peer_id)}:{max(user_id, peer_id)}"
    existing = await db.fetchval('SELECT id FROM "Conversation" WHERE "directKey" = $1', direct_key)
    if existing:
        return existing

    try:
        async with db.transaction() as conn:
            conversation_id = await conn.fetchval(
                'INSERT INTO "Conversation" (type, "directKey") VALUES (\'direct\', $1) RETURNING id',
                direct_key,
            )
            await conn.executemany(
                'INSERT INTO "ConversationMember" ("conversationId", "userId") VALUES ($1, $2)',
                [(conversation_id, user_id), (conversation_id, peer_id)],
            )
    except db.UniqueViolation:
        return await db.fetchval('SELECT id FROM "Conversation" WHERE "directKey" = $1', direct_key)

    await realtime.join_conversation([user_id, peer_id], conversation_id)
    return conversation_id


# Модерация: текст стираем, строку оставляем — на её id завязаны курсоры
# истории и отметки прочтения. Личные переписки модерация не трогает
async def delete_message(message_id: int):
    message = await db.fetchrow(
        """
        SELECT m.kind, m."deletedAt", m."conversationId", c.type
        FROM "Message" m JOIN "Conversation" c ON c.id = m."conversationId"
        WHERE m.id = $1
        """,
        message_id,
    )
    if not message or message["type"] == "direct":
        raise not_found("Сообщение не найдено")
    if message["kind"] == "system":
        raise bad_request("Системные сообщения не удаляются")
    if message["deletedAt"]:
        raise conflict("Сообщение уже удалено")

    await db.execute('UPDATE "Message" SET "deletedAt" = $2, body = \'\' WHERE id = $1', message_id, db.now())
    conversation_id = message["conversationId"]
    await realtime.emit_to_conversation(
        conversation_id,
        "message:deleted",
        {"conversationId": conversation_id, "messageId": message_id},
    )


async def toggle_reaction(user_id: int, message_id: int, emoji: str) -> list[dict]:
    if emoji not in REACTIONS:
        raise bad_request("Такой реакции нет")
    # членство проверяем тем же запросом: чужак на любой id получает одинаковый ответ
    # и не узнает перебором, есть ли сообщение и удалено ли оно
    message = await db.fetchrow(
        """
        SELECT m."conversationId", m.kind, m."deletedAt"
        FROM "Message" m
        JOIN "ConversationMember" cm ON cm."conversationId" = m."conversationId" AND cm."userId" = $2
        WHERE m.id = $1
        """,
        message_id,
        user_id,
    )
    if not message or message["kind"] != "text" or message["deletedAt"]:
        raise not_found("Сообщение не найдено")
    conversation_id = message["conversationId"]

    # была реакция — снимаем, не было — ставим. ON CONFLICT спасает от двойного клика
    removed = await db.execute(
        'DELETE FROM "Reaction" WHERE "messageId" = $1 AND "userId" = $2 AND emoji = $3',
        message_id,
        user_id,
        emoji,
    )
    if not removed:
        await db.execute(
            'INSERT INTO "Reaction" ("messageId", "userId", emoji) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
            message_id,
            user_id,
            emoji,
        )

    rows = await db.fetch(
        'SELECT emoji, "userId" FROM "Reaction" WHERE "messageId" = $1 ORDER BY "createdAt"',
        message_id,
    )
    reactions = group_reactions(rows)
    await realtime.emit_to_conversation(
        conversation_id,
        "message:reactions",
        {"conversationId": conversation_id, "messageId": message_id, "reactions": reactions},
    )
    return reactions
