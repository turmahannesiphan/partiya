from app import db
from app.errors import bad_request, conflict, not_found


async def create_report(reporter_id: int, message_id: int | None, user_id: int | None, reason: str):
    reported_user_id = user_id

    if message_id:
        # жаловаться можно только на то, что сам видишь; чужой чат и несуществующее сообщение неотличимы
        message = await db.fetchrow(
            """
            SELECT m."senderId", m.kind
            FROM "Message" m
            JOIN "ConversationMember" cm ON cm."conversationId" = m."conversationId" AND cm."userId" = $2
            WHERE m.id = $1
            """,
            message_id,
            reporter_id,
        )
        if not message or message["kind"] != "text":
            raise not_found("Сообщение не найдено")
        reported_user_id = message["senderId"]
    elif reported_user_id:
        if not await db.fetchval('SELECT 1 FROM "User" WHERE id = $1', reported_user_id):
            raise not_found("Пользователь не найден")
    else:
        raise bad_request("Укажи, на что жалоба")

    if reported_user_id == reporter_id:
        raise bad_request("На себя жаловаться нельзя")

    if message_id:
        duplicate = await db.fetchval(
            'SELECT 1 FROM "Report" WHERE "reporterId" = $1 AND status = \'open\' AND "messageId" = $2',
            reporter_id,
            message_id,
        )
    else:
        duplicate = await db.fetchval(
            """
            SELECT 1 FROM "Report"
            WHERE "reporterId" = $1 AND status = 'open' AND "reportedUserId" = $2 AND "messageId" IS NULL
            """,
            reporter_id,
            reported_user_id,
        )
    if duplicate:
        raise conflict("Ты уже пожаловался, модераторы посмотрят")

    await db.execute(
        'INSERT INTO "Report" ("reporterId", "reportedUserId", "messageId", reason) VALUES ($1, $2, $3, $4)',
        reporter_id,
        reported_user_id,
        message_id,
        reason,
    )


async def list_reports(status: str) -> list[dict]:
    # открытые — сначала старые (их дольше ждут), закрытые — сначала свежие
    order = "ASC" if status == "open" else "DESC"
    rows = await db.fetch(
        f"""
        SELECT
            r.id, r.reason, r.status, r."createdAt",
            json_build_object('id', rep.id, 'username', rep.username) AS reporter,
            ru.id AS "ruId", ru.username AS "ruUsername", ru."blockedAt" AS "ruBlockedAt",
            m.id AS "mId", m.body AS "mBody", m."deletedAt" AS "mDeletedAt", m."conversationId" AS "mConversationId",
            c.type AS "conversationType"
        FROM "Report" r
        JOIN "User" rep ON rep.id = r."reporterId"
        LEFT JOIN "User" ru ON ru.id = r."reportedUserId"
        LEFT JOIN "Message" m ON m.id = r."messageId"
        LEFT JOIN "Conversation" c ON c.id = m."conversationId"
        WHERE r.status = $1
        ORDER BY r."createdAt" {order}
        LIMIT 100
        """,
        status,
    )

    result = []
    for r in rows:
        reported = None
        if r["ruId"]:
            reported = {"id": r["ruId"], "username": r["ruUsername"], "blocked": r["ruBlockedAt"] is not None}
        message = None
        if r["mId"]:
            message = {
                "id": r["mId"],
                "body": "" if r["mDeletedAt"] else r["mBody"],
                "deleted": r["mDeletedAt"] is not None,
                "conversationId": r["mConversationId"],
                # личку модерация не открывает — текст виден только в самой жалобе
                "isDirect": r["conversationType"] == "direct",
            }
        result.append(
            {
                "id": r["id"],
                "reason": r["reason"],
                "status": r["status"],
                "createdAt": r["createdAt"],
                "reporter": r["reporter"],
                "reportedUser": reported,
                "message": message,
            }
        )
    return result


async def resolve_report(report_id: int):
    updated = await db.execute(
        "UPDATE \"Report\" SET status = 'resolved', \"resolvedAt\" = $2 WHERE id = $1 AND status = 'open'",
        report_id,
        db.now(),
    )
    if not updated:
        raise not_found("Жалоба не найдена или уже закрыта")
