-- Демо-запросы по темам курса Databases, на таблицах «Партии».
--
-- Запуск локально:  cd server && uv run python -m scripts.db_demo
-- Или вручную:      psql "<строка подключения>" -f server/demo.sql
--
-- Весь файл — одна транзакция с ROLLBACK в конце: демо-данные добавляются,
-- на них выполняются запросы, а потом всё откатывается. База остаётся как была.

\pset footer off
\echo
\echo '========== Неделя 3. DML: тестовые данные =========='

BEGIN;

INSERT INTO "City" ("name", "lat", "lng") VALUES ('Алматы', 43.2389, 76.8897)
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "User" ("email", "username", "passwordHash", "xp", "cityId")
SELECT v.email, v.username, 'demo', v.xp, (SELECT "id" FROM "City" WHERE "name" = 'Алматы')
FROM (VALUES
  ('aru@demo.local',   'demo_aru',   320),
  ('timur@demo.local', 'demo_timur', 150),
  ('dana@demo.local',  'demo_dana',  150),
  ('erlan@demo.local', 'demo_erlan',  40)
) AS v (email, username, xp);

-- игра: сначала чат (Conversation), потом сама игра, которая на него ссылается
WITH conv AS (
  INSERT INTO "Conversation" ("type") VALUES ('game') RETURNING "id"
)
INSERT INTO "Game" ("title", "gameName", "place", "startsAt", "maxPlayers", "cityId", "hostId", "conversationId")
SELECT 'Демо: Каркассон в антикафе', 'Каркассон', 'Абая 52', now() + interval '2 days', 5,
       (SELECT "id" FROM "City" WHERE "name" = 'Алматы'),
       (SELECT "id" FROM "User" WHERE "username" = 'demo_aru'),
       conv."id"
FROM conv;

WITH conv AS (
  INSERT INTO "Conversation" ("type") VALUES ('game') RETURNING "id"
)
INSERT INTO "Game" ("title", "gameName", "startsAt", "maxPlayers", "cityId", "hostId", "conversationId")
SELECT 'Демо: Мафия', 'Мафия', now() + interval '5 days', 10,
       (SELECT "id" FROM "City" WHERE "name" = 'Алматы'),
       (SELECT "id" FROM "User" WHERE "username" = 'demo_timur'),
       conv."id"
FROM conv;

-- участники: кто в какую игру записался
INSERT INTO "ConversationMember" ("conversationId", "userId", "role")
SELECT g."conversationId", u."id", CASE WHEN u."id" = g."hostId" THEN 'owner' ELSE 'member' END
FROM "Game" g
JOIN "User" u ON u."username" IN ('demo_aru', 'demo_timur', 'demo_dana')
WHERE g."title" = 'Демо: Каркассон в антикафе';

INSERT INTO "ConversationMember" ("conversationId", "userId", "role")
SELECT g."conversationId", u."id", CASE WHEN u."id" = g."hostId" THEN 'owner' ELSE 'member' END
FROM "Game" g
JOIN "User" u ON u."username" IN ('demo_timur', 'demo_erlan')
WHERE g."title" = 'Демо: Мафия';

-- сообщения в чате первой игры, второе и третье — ответы на предыдущее
INSERT INTO "Message" ("conversationId", "senderId", "body")
SELECT g."conversationId", u."id", 'Во что играем?'
FROM "Game" g, "User" u WHERE g."title" = 'Демо: Каркассон в антикафе' AND u."username" = 'demo_dana';

INSERT INTO "Message" ("conversationId", "senderId", "body", "replyToId")
SELECT g."conversationId", u."id", 'Каркассон, я принесу коробку', (SELECT max("id") FROM "Message")
FROM "Game" g, "User" u WHERE g."title" = 'Демо: Каркассон в антикафе' AND u."username" = 'demo_aru';

INSERT INTO "Message" ("conversationId", "senderId", "body", "replyToId")
SELECT g."conversationId", u."id", 'Тогда беру дополнение с рекой', (SELECT max("id") FROM "Message")
FROM "Game" g, "User" u WHERE g."title" = 'Демо: Каркассон в антикафе' AND u."username" = 'demo_timur';

-- UPDATE и DELETE
UPDATE "User" SET "bio" = 'Люблю евро-игры' WHERE "username" = 'demo_aru';
DELETE FROM "Message" WHERE "body" = 'несуществующее сообщение';

SELECT "username", "xp", "bio" FROM "User" WHERE "username" LIKE 'demo\_%' ORDER BY "username";


\echo '========== Неделя 2. DDL: своя таблица с ограничениями =========='

-- обычная таблица, а не TEMP: временной нельзя ссылаться на постоянные. Её всё равно уберёт ROLLBACK
CREATE TABLE demo_rating (
  "id"      SERIAL PRIMARY KEY,
  "gameId"  INTEGER NOT NULL REFERENCES "Game" ("id") ON DELETE CASCADE,
  "userId"  INTEGER NOT NULL,
  "stars"   INTEGER NOT NULL CHECK ("stars" BETWEEN 1 AND 5),
  UNIQUE ("gameId", "userId")
);
ALTER TABLE demo_rating ADD COLUMN "comment" TEXT DEFAULT '';

SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_name = 'demo_rating'
ORDER BY ordinal_position;


\echo '========== Неделя 4. SELECT, WHERE, ORDER BY, LIMIT =========='

SELECT "title", "maxPlayers", to_char("startsAt", 'DD.MM HH24:MI') AS "когда"
FROM "Game"
WHERE "title" LIKE 'Демо:%' AND "startsAt" > now()
ORDER BY "startsAt"
LIMIT 10;


\echo '========== Неделя 5. Функции и операторы =========='

SELECT
  upper("username")                        AS "ник капсом",
  length("username")                       AS "длина",
  "xp" / 50 + 1                            AS "грубый уровень",
  "email" ILIKE '%@demo.local'             AS "демо-почта",
  COALESCE(NULLIF("bio", ''), '— пусто —') AS "о себе",
  date_trunc('day', "createdAt")::date     AS "дата регистрации"
FROM "User"
WHERE "username" LIKE 'demo\_%'
ORDER BY "xp" DESC;


\echo '========== Неделя 6. Ограничения: CHECK, UNIQUE, FOREIGN KEY =========='

-- Каждая попытка ловится в своём блоке, иначе ошибка оборвала бы всю транзакцию
DO $$
BEGIN
  BEGIN
    UPDATE "Game" SET "maxPlayers" = 100 WHERE "title" = 'Демо: Мафия';
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'CHECK: %', SQLERRM;
  END;

  BEGIN
    INSERT INTO "User" ("email", "username", "passwordHash") VALUES ('x@demo.local', 'Плохой Ник', 'demo');
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'CHECK: %', SQLERRM;
  END;

  BEGIN
    INSERT INTO "User" ("email", "username", "passwordHash") VALUES ('aru@demo.local', 'demo_copy', 'demo');
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'UNIQUE: %', SQLERRM;
  END;

  BEGIN
    INSERT INTO "ConversationMember" ("conversationId", "userId") VALUES (-1, -1);
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'FOREIGN KEY: %', SQLERRM;
  END;
END;
$$;

-- все CHECK-ограничения схемы
SELECT conrelid::regclass AS "таблица", conname AS "ограничение", pg_get_constraintdef(oid) AS "условие"
FROM pg_constraint
WHERE contype = 'c' AND connamespace = 'public'::regnamespace
ORDER BY 1, 2;


\echo '========== Неделя 7. NULL, агрегаты, подзапросы, операции над множествами =========='

-- NULL: у кого не заполнен город, и как NULL ведёт себя в сравнении
SELECT count(*) FILTER (WHERE "cityId" IS NULL)     AS "без города",
       count(*) FILTER (WHERE "cityId" IS NOT NULL) AS "с городом",
       (NULL = NULL) IS NULL                        AS "NULL = NULL даёт NULL"
FROM "User";

-- агрегаты с GROUP BY и HAVING: города, где есть хотя бы одна игра
SELECT c."name" AS "город", count(g."id") AS "игр", round(avg(g."maxPlayers"), 1) AS "среднее мест"
FROM "City" c
JOIN "Game" g ON g."cityId" = c."id"
GROUP BY c."name"
HAVING count(g."id") > 0
ORDER BY "игр" DESC;

-- вложенный подзапрос: игроки, у которых опыт выше среднего
SELECT "username", "xp"
FROM "User"
WHERE "username" LIKE 'demo\_%'
  AND "xp" > (SELECT avg("xp") FROM "User" WHERE "username" LIKE 'demo\_%');

-- EXISTS: кто не записан ни в одну игру
SELECT u."username"
FROM "User" u
WHERE u."username" LIKE 'demo\_%'
  AND NOT EXISTS (SELECT 1 FROM "ConversationMember" cm WHERE cm."userId" = u."id");

-- UNION / INTERSECT / EXCEPT: участники двух игр
WITH carcassonne AS (
  SELECT cm."userId" FROM "ConversationMember" cm JOIN "Game" g ON g."conversationId" = cm."conversationId"
  WHERE g."title" = 'Демо: Каркассон в антикафе'
), mafia AS (
  SELECT cm."userId" FROM "ConversationMember" cm JOIN "Game" g ON g."conversationId" = cm."conversationId"
  WHERE g."title" = 'Демо: Мафия'
)
SELECT 'в любой из игр' AS "множество", string_agg(u."username", ', ' ORDER BY u."username") AS "игроки"
FROM (SELECT "userId" FROM carcassonne UNION SELECT "userId" FROM mafia) s JOIN "User" u ON u."id" = s."userId"
UNION ALL
SELECT 'в обеих', string_agg(u."username", ', ' ORDER BY u."username")
FROM (SELECT "userId" FROM carcassonne INTERSECT SELECT "userId" FROM mafia) s JOIN "User" u ON u."id" = s."userId"
UNION ALL
SELECT 'только в Каркассоне', string_agg(u."username", ', ' ORDER BY u."username")
FROM (SELECT "userId" FROM carcassonne EXCEPT SELECT "userId" FROM mafia) s JOIN "User" u ON u."id" = s."userId";


\echo '========== Недели 9–12. JOIN =========='

-- INNER JOIN: кто организатор и где
SELECT g."title", u."username" AS "организатор", c."name" AS "город"
FROM "Game" g
JOIN "User" u ON u."id" = g."hostId"
JOIN "City" c ON c."id" = g."cityId"
WHERE g."title" LIKE 'Демо:%';

-- LEFT JOIN: все демо-игроки и их игры, включая тех, кто никуда не записан
SELECT u."username", g."title"
FROM "User" u
LEFT JOIN "ConversationMember" cm ON cm."userId" = u."id"
LEFT JOIN "Game" g ON g."conversationId" = cm."conversationId"
WHERE u."username" LIKE 'demo\_%'
ORDER BY u."username", g."title";

-- самосоединение: сообщение и то, на что оно отвечает
SELECT m."body" AS "сообщение", parent."body" AS "в ответ на"
FROM "Message" m
JOIN "Message" parent ON parent."id" = m."replyToId"
JOIN "User" u ON u."id" = m."senderId"
WHERE u."username" LIKE 'demo\_%';


\echo '========== Недели 9–12. Представление (VIEW) GameSeats =========='

SELECT "title", "city", "players", "maxPlayers", "freeSeats"
FROM "GameSeats"
WHERE "title" LIKE 'Демо:%'
ORDER BY "freeSeats";


\echo '========== Недели 9–12. Транзакции: SAVEPOINT и откат части работы =========='

SAVEPOINT before_kick;
DELETE FROM "ConversationMember"
WHERE "userId" = (SELECT "id" FROM "User" WHERE "username" = 'demo_dana');
SELECT count(*) AS "участников после удаления Даны" FROM "ConversationMember" cm
JOIN "Game" g ON g."conversationId" = cm."conversationId" WHERE g."title" = 'Демо: Каркассон в антикафе';
ROLLBACK TO SAVEPOINT before_kick;
SELECT count(*) AS "после ROLLBACK TO SAVEPOINT" FROM "ConversationMember" cm
JOIN "Game" g ON g."conversationId" = cm."conversationId" WHERE g."title" = 'Демо: Каркассон в антикафе';


\echo '========== Недели 9–12. Целостность: ON DELETE CASCADE =========='

SAVEPOINT before_cascade;
SELECT count(*) AS "сообщений до удаления" FROM "Message" m
JOIN "Game" g ON g."conversationId" = m."conversationId" WHERE g."title" = 'Демо: Каркассон в антикафе';
-- удаляем чат — игра, участники и сообщения уходят каскадом
DELETE FROM "Conversation" WHERE "id" = (SELECT "conversationId" FROM "Game" WHERE "title" = 'Демо: Каркассон в антикафе');
SELECT (SELECT count(*) FROM "Game" WHERE "title" = 'Демо: Каркассон в антикафе') AS "игр осталось",
       (SELECT count(*) FROM "Message" WHERE "body" = 'Во что играем?') AS "сообщений осталось";
ROLLBACK TO SAVEPOINT before_cascade;

-- правила удаления всех внешних ключей
SELECT conrelid::regclass AS "таблица", conname AS "внешний ключ",
       CASE confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' WHEN 'r' THEN 'RESTRICT' ELSE confdeltype::text END AS "ON DELETE"
FROM pg_constraint
WHERE contype = 'f' AND connamespace = 'public'::regnamespace
ORDER BY 1, 2;


\echo '========== Недели 9–12. Типы данных и индексы =========='

SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name = 'Game'
ORDER BY ordinal_position;

SELECT tablename AS "таблица", indexname AS "индекс", indexdef AS "определение"
FROM pg_indexes
WHERE schemaname = 'public'
ORDER BY 1, 2;


\echo '========== Недели 9–12. Авторизация: роль только для чтения =========='

SELECT grantee AS "роль", table_name AS "объект", privilege_type AS "право"
FROM information_schema.role_table_grants
WHERE grantee = 'partiya_readonly'
ORDER BY 2;


\echo '========== Недели 13–14. Триггер: новое сообщение поднимает чат =========='

SELECT c."lastMessageAt" AS "до"
FROM "Conversation" c JOIN "Game" g ON g."conversationId" = c."id"
WHERE g."title" = 'Демо: Мафия';

INSERT INTO "Message" ("conversationId", "senderId", "body", "createdAt")
SELECT g."conversationId", g."hostId", 'Собираемся в 19:00', now() + interval '1 minute'
FROM "Game" g WHERE g."title" = 'Демо: Мафия';

SELECT c."lastMessageAt" AS "после — обновил триггер"
FROM "Conversation" c JOIN "Game" g ON g."conversationId" = c."id"
WHERE g."title" = 'Демо: Мафия';


\echo '========== Недели 13–14. Функция unread_counts и процедура =========='

SELECT g."title", f."unread" AS "непрочитанных у Эрлана"
FROM unread_counts((SELECT "id" FROM "User" WHERE "username" = 'demo_erlan')) f
JOIN "Game" g ON g."conversationId" = f."conversationId";

INSERT INTO "Session" ("tokenHash", "userId", "expiresAt")
SELECT 'demo-expired', "id", now() - interval '1 day' FROM "User" WHERE "username" = 'demo_aru';
CALL delete_expired_sessions();
SELECT count(*) AS "просроченных сессий после CALL" FROM "Session" WHERE "tokenHash" = 'demo-expired';


\echo '========== Недели 13–14. Рекурсивный запрос: цепочка ответов =========='

SELECT * FROM reply_chain((SELECT max("id") FROM "Message" WHERE "body" = 'Тогда беру дополнение с рекой'));

-- то же самое без функции, прямо через WITH RECURSIVE
WITH RECURSIVE chain AS (
  SELECT "id", "replyToId", "body", 0 AS depth
  FROM "Message" WHERE "body" = 'Тогда беру дополнение с рекой'
  UNION ALL
  SELECT m."id", m."replyToId", m."body", chain.depth + 1
  FROM "Message" m JOIN chain ON m."id" = chain."replyToId"
)
SELECT depth, "body" FROM chain ORDER BY depth;


\echo '========== Недели 13–14. Продвинутая агрегация: окна, ROLLUP =========='

-- оконная функция внутри представления PlayerRating
SELECT "username", "city", "xp", "cityRank"
FROM "PlayerRating"
WHERE "username" LIKE 'demo\_%'
ORDER BY "cityRank";

-- окна прямо в запросе: доля опыта и разница с лидером
SELECT "username", "xp",
       round(100.0 * "xp" / sum("xp") OVER (), 1)  AS "% от общего опыта",
       max("xp") OVER () - "xp"                    AS "отстаёт от лидера",
       row_number() OVER (ORDER BY "xp" DESC)      AS "№"
FROM "User"
WHERE "username" LIKE 'demo\_%';

-- ROLLUP: места по играм и общий итог одной строкой
SELECT COALESCE(g."title", 'ИТОГО') AS "игра", sum(s."players") AS "записалось", sum(s."freeSeats") AS "свободно"
FROM "GameSeats" s JOIN "Game" g ON g."id" = s."gameId"
WHERE g."title" LIKE 'Демо:%'
GROUP BY ROLLUP (g."title")
ORDER BY g."title" NULLS LAST;


\echo '========== Недели 13–14. Оптимизация: план запроса =========='

-- индекс Game(cityId, startsAt) под главный экран «игры в моём городе»
SET LOCAL enable_seqscan = off; -- на крошечной таблице Postgres и так выбрал бы полный проход
EXPLAIN (COSTS OFF)
SELECT "id", "title" FROM "Game"
WHERE "cityId" = (SELECT "id" FROM "City" WHERE "name" = 'Алматы') AND "startsAt" > now()
ORDER BY "startsAt";


\echo '========== Конец: всё откатываем =========='
ROLLBACK;
