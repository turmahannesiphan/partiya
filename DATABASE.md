# База данных «Партии»

PostgreSQL 17, локально и на Neon. Сервер на Python (FastAPI) работает с базой через asyncpg обычным SQL, без ORM. Схема — в SQL-миграциях.
Ниже — где в проекте лежит каждая тема курса Databases и как её показать.

## Файлы

| Файл | Что внутри |
|---|---|
| [`server/migrations/20261119000000_init.sql`](server/migrations/20261119000000_init.sql) | DDL: 15 таблиц, первичные и внешние ключи, индексы |
| [`server/migrations/20261121174830_game_place_point.sql`](server/migrations/20261121174830_game_place_point.sql) | `ALTER TABLE`: координаты своего места у игры |
| [`server/migrations/20261206120000_sql_features.sql`](server/migrations/20261206120000_sql_features.sql) | CHECK, триггер, функции, процедура, рекурсивный запрос, представления, роль с GRANT |
| [`server/demo.sql`](server/demo.sql) | Запросы по темам курса на демо-данных, с заголовками по неделям |
| [`server/app/migrate.py`](server/app/migrate.py) | Раннер миграций (таблица `_migrations`) и сид справочников |
| [`server/tests/test_db.py`](server/tests/test_db.py) | Автотесты на всё из миграции `sql_features` |

## Темы курса

| Неделя | Тема | Где |
|---|---|---|
| 1 | Проектирование, нормализация | 15 таблиц в 3НФ: город, площадка, игра, чат, участники, сообщения… Повторяющихся данных нет, связи многие-ко-многим через таблицы `UserInterest`, `ConversationMember` |
| 2 | DDL | `20261119000000_init.sql` — `CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE` |
| 3 | DML | `demo.sql`, блок «Неделя 3»: `INSERT … SELECT`, `INSERT … RETURNING` внутри `WITH`, `UPDATE` (`DELETE` — дальше, в блоках про транзакции и каскад) |
| 4 | SELECT, WHERE, ORDER BY, LIMIT | `demo.sql`, «Неделя 4» |
| 5 | Функции и операторы | `demo.sql`, «Неделя 5»: `upper`, `length`, `ILIKE`, `COALESCE`, `NULLIF`, `date_trunc` |
| 6 | Ограничения | 9 CHECK в `sql_features` (ник по регулярке, `maxPlayers BETWEEN 2 AND 30`, нельзя заблокировать себя…). В `demo.sql` нарочно нарушаются CHECK (`maxPlayers`, ник), UNIQUE и FOREIGN KEY, а все CHECK выводятся из `pg_constraint` |
| 7 | NULL, агрегаты, подзапросы, UNION/INTERSECT/EXCEPT | `demo.sql`, «Неделя 7»: `GROUP BY … HAVING`, `FILTER`, подзапрос со средним, `NOT EXISTS`, все три операции над множествами |
| 9–12 | JOIN | INNER, LEFT и самосоединение `Message → Message` (ответ на сообщение) |
| 9–12 | Представления | `GameSeats` — игры со свободными местами; `PlayerRating` — рейтинг |
| 9–12 | Транзакции | `demo.sql`: `BEGIN … ROLLBACK`, `SAVEPOINT`. В коде: запись в игру идёт в транзакции `SERIALIZABLE`, чтобы двое не заняли последнее место одновременно — [`games.py: join_game`](server/app/services/games.py) |
| 9–12 | Целостность | 25 внешних ключей с `CASCADE` / `SET NULL` / `RESTRICT`. В `demo.sql` удаляется чат — и игра с сообщениями уходят каскадом |
| 9–12 | Типы данных | `SERIAL`, `INTEGER`, `TEXT`, `BOOLEAN`, `TIMESTAMP(3)`, `DOUBLE PRECISION`, `BYTEA` (аватарки) |
| 9–12 | Индексы | 23 индекса помимо первичных ключей, из них 10 уникальных. Составной `Game(cityId, startsAt)` под главный экран, `Message(senderId, clientId)` против дублей при повторной отправке |
| 9–12 | Авторизация | Роль `partiya_readonly`: читает справочники, игры, группы и представления, но не таблицу `User` с почтами и хешами паролей |
| 13–14 | Функции и процедуры | `unread_counts(user)` — непрочитанные во всех чатах; `delete_expired_sessions()` — процедура, сервер вызывает её через `CALL` раз в час |
| 13–14 | Триггеры | `message_touch_conversation`: новое сообщение само поднимает чат наверх списка |
| 13–14 | Рекурсивные запросы | `reply_chain(message)` — `WITH RECURSIVE` по цепочке «ответ на ответ» |
| 13–14 | Продвинутая агрегация | `RANK() OVER (PARTITION BY город)` в `PlayerRating`; в `demo.sql` ещё `sum() OVER ()`, `row_number()`, `GROUP BY ROLLUP` |
| 13–14 | Оптимизация | `EXPLAIN` в конце `demo.sql` показывает, что поиск игр идёт по индексу `Game_cityId_startsAt_idx` |
| — | База в веб-приложении | Весь проект. Функцию, процедуру и триггер использует живой сервер: [`chat.py`](server/app/services/chat.py) (`unread_counts`), [`security.py`](server/app/security.py) (`CALL delete_expired_sessions()`) |

## Как показать

**1. Прогнать демо** — одна команда, все темы по порядку:

```bash
npm run db:demo
```

Нужен установленный `psql` (на маке `brew install postgresql`). Скрипт берёт базу из `server/.env`,
добавляет демо-игроков `demo_aru`, `demo_timur`, `demo_dana`, `demo_erlan` и две игры, выполняет
запросы и в конце делает `ROLLBACK` — в базе ничего не остаётся. Можно запускать сколько угодно раз.

Удобнее показывать по частям: открыть `demo.sql` в редакторе рядом с терминалом и листать вывод
по заголовкам `===== Неделя N =====`.

**2. Показать автотесты** — что база сама держит правила:

```bash
cd server && uv run pytest tests/test_db.py -v
```

**3. Показать схему глазами** — `psql "$DATABASE_URL" -c '\d+ "Game"'` или любой GUI (DBeaver, TablePlus, Postgres.app). Полная схема с связями — в [PROJECT.md](PROJECT.md#база-данных).

**4. На живой базе (Neon)** — в панели Neon открыть SQL Editor и вставить любой запрос из `demo.sql`
без строк, начинающихся с `\` (это команды psql, редактор их не понимает). Ещё можно спросить
`SELECT * FROM "GameSeats"` или `SELECT * FROM "PlayerRating"` — там уже настоящие данные.

## Если роль не создалась

Создавать роли можно не везде. Если у пользователя базы нет права `CREATEROLE`, миграция пропускает
этот шаг и пишет предупреждение. На Neon право есть. Локально роль создаётся от суперпользователя
(на маке это твой системный пользователь):

```bash
psql -d partiya -c "CREATE ROLE partiya_readonly NOLOGIN" \
  -c 'GRANT USAGE ON SCHEMA public TO partiya_readonly' \
  -c 'GRANT SELECT ON "City", "Interest", "Location", "Game", "Group", "GameSeats", "PlayerRating" TO partiya_readonly'
```
