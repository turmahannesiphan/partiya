-- Ограничения, представления, функции, триггер и роль, которые Prisma не умеет описывать в schema.prisma.
-- Миграция написана руками; Prisma просто выполняет её как есть.

-- CHECK: те же правила, что проверяет сервер, теперь держит и сама база —
-- кривые данные не попадут даже через ручной INSERT
ALTER TABLE "User" ADD CONSTRAINT "User_username_check" CHECK ("username" ~ '^[a-z0-9_]{3,20}$');
ALTER TABLE "User" ADD CONSTRAINT "User_xp_check" CHECK ("xp" >= 0);
ALTER TABLE "User" ADD CONSTRAINT "User_role_check" CHECK ("role" IN ('user', 'moderator', 'admin'));
ALTER TABLE "UserBlock" ADD CONSTRAINT "UserBlock_not_self_check" CHECK ("blockerId" <> "blockedId");
ALTER TABLE "Game" ADD CONSTRAINT "Game_maxPlayers_check" CHECK ("maxPlayers" BETWEEN 2 AND 30);
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_type_check" CHECK ("type" IN ('direct', 'group', 'game'));
ALTER TABLE "Message" ADD CONSTRAINT "Message_kind_check" CHECK ("kind" IN ('text', 'system'));
ALTER TABLE "Location" ADD CONSTRAINT "Location_kind_check" CHECK ("kind" IN ('club', 'anticafe', 'bar', 'library'));
ALTER TABLE "Report" ADD CONSTRAINT "Report_status_check" CHECK ("status" IN ('open', 'resolved'));

-- Триггер: новое сообщение поднимает чат наверх списка. Раньше это делал сервер
-- отдельным UPDATE после каждого INSERT
CREATE FUNCTION touch_conversation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Conversation"
  SET "lastMessageAt" = NEW."createdAt"
  WHERE "id" = NEW."conversationId" AND "lastMessageAt" < NEW."createdAt";
  RETURN NEW;
END;
$$;

CREATE TRIGGER message_touch_conversation
AFTER INSERT ON "Message"
FOR EACH ROW EXECUTE FUNCTION touch_conversation();

-- Функция: непрочитанные во всех чатах пользователя одним запросом.
-- У каждого участника свой lastReadMessageId, поэтому JOIN по условию «id больше прочитанного».
-- senderId <> p_user отсекает и свои сообщения, и системные (у них senderId NULL)
CREATE FUNCTION unread_counts(p_user INTEGER)
RETURNS TABLE ("conversationId" INTEGER, "unread" INTEGER)
LANGUAGE sql STABLE AS $$
  SELECT cm."conversationId", COUNT(m."id")::INTEGER
  FROM "ConversationMember" cm
  JOIN "Message" m ON m."conversationId" = cm."conversationId" AND m."id" > cm."lastReadMessageId"
  WHERE cm."userId" = p_user AND m."senderId" <> p_user AND m."deletedAt" IS NULL
  GROUP BY cm."conversationId"
$$;

-- Процедура: чистка просроченных сессий, сервер вызывает её раз в час через CALL
CREATE PROCEDURE delete_expired_sessions()
LANGUAGE sql AS $$
  DELETE FROM "Session" WHERE "expiresAt" < now();
$$;

-- Рекурсивный запрос: цепочка ответов вверх — на что ответили, на что ответили до этого и т. д.
CREATE FUNCTION reply_chain(p_message INTEGER)
RETURNS TABLE ("depth" INTEGER, "id" INTEGER, "sender" TEXT, "body" TEXT, "createdAt" TIMESTAMP(3))
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE chain AS (
    SELECT m."id", m."replyToId", 0 AS depth
    FROM "Message" m
    WHERE m."id" = p_message
    UNION ALL
    SELECT parent."id", parent."replyToId", chain.depth + 1
    FROM "Message" parent
    JOIN chain ON parent."id" = chain."replyToId"
    WHERE chain.depth < 50
  )
  SELECT chain.depth, m."id", u."username", CASE WHEN m."deletedAt" IS NULL THEN m."body" ELSE '' END, m."createdAt"
  FROM chain
  JOIN "Message" m ON m."id" = chain."id"
  LEFT JOIN "User" u ON u."id" = m."senderId"
  ORDER BY chain.depth
$$;

-- Представление: игры с числом записавшихся и свободными местами.
-- LEFT JOIN — чтобы игра без участников тоже попала (на деле там всегда есть организатор)
CREATE VIEW "GameSeats" AS
SELECT
  g."id" AS "gameId",
  g."title",
  g."startsAt",
  c."name" AS "city",
  g."maxPlayers",
  COUNT(cm."userId")::INTEGER AS "players",
  g."maxPlayers" - COUNT(cm."userId")::INTEGER AS "freeSeats"
FROM "Game" g
JOIN "City" c ON c."id" = g."cityId"
LEFT JOIN "ConversationMember" cm ON cm."conversationId" = g."conversationId"
GROUP BY g."id", c."name";

-- Представление с оконной функцией: место игрока по опыту внутри своего города.
-- RANK даёт одинаковое место при равном опыте. Персонал и заблокированных не считаем
CREATE VIEW "PlayerRating" AS
SELECT
  u."id" AS "userId",
  u."username",
  c."name" AS "city",
  u."xp",
  RANK() OVER (PARTITION BY u."cityId" ORDER BY u."xp" DESC) AS "cityRank"
FROM "User" u
JOIN "City" c ON c."id" = u."cityId"
WHERE u."role" = 'user' AND u."blockedAt" IS NULL;

-- Роль только для чтения — например, для аналитики. Видит справочники, игры и
-- представления, но не таблицу User с почтами и хешами паролей. Через PlayerRating
-- ник и опыт видны: представление читает User правами своего владельца.
-- Если у пользователя базы нет права создавать роли (локальная база, часть хостингов),
-- пропускаем этот шаг, а не валим миграцию
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'partiya_readonly') THEN
    CREATE ROLE partiya_readonly NOLOGIN;
  END IF;
  GRANT USAGE ON SCHEMA public TO partiya_readonly;
  GRANT SELECT ON "City", "Interest", "Location", "Game", "Group", "GameSeats", "PlayerRating" TO partiya_readonly;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'нет прав на CREATE ROLE — роль partiya_readonly не создана';
END;
$$;
