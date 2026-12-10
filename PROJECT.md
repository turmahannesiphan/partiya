# Как устроена «Партия»

Три части: **фронт** (React, `client/`), **бэкенд** (Python + FastAPI, `server/`) и **база** (PostgreSQL).
В проде всё это один Docker-контейнер на Render: Python-сервер отдаёт и API, и собранный фронт, база — в Neon.

```
браузер ──HTTP /api/*──────▶ FastAPI ──asyncpg (SQL)──▶ PostgreSQL
        ──WebSocket /socket.io▶ python-socketio ─┘
```

Быстрый запуск и деплой — в [README.md](README.md), темы курса по базам данных и как их показать — в [DATABASE.md](DATABASE.md).

---

## Бэкенд

**Стек:** Python 3.12, FastAPI, uvicorn, python-socketio, asyncpg, pydantic 2, bcrypt, httpx.
Зависимости — в `server/pyproject.toml`, ставятся через `uv sync`. ORM нет: все запросы написаны на SQL руками.

### Файлы

| Файл | Что делает |
|---|---|
| `app/main.py` | Собирает приложение: lifespan (пул базы, фоновые задачи), middleware, обработчики ошибок, роутеры, отдача фронта в проде. Экспортирует `asgi` — FastAPI + Socket.IO в одном ASGI-приложении |
| `app/config.py` | Переменные окружения: `DATABASE_URL`, `APP_ENV`, `CLIENT_ORIGIN` (вместе с `RENDER_EXTERNAL_URL`), `TRUST_PROXY`, `PORT`, `BCRYPT_ROUNDS` |
| `app/db.py` | Пул asyncpg, кодеки дат и JSON, `transaction()`, экранирование для `LIKE` |
| `app/security.py` | Хеши паролей (bcrypt), сессии, cookie |
| `app/validation.py` | Общие правила для pydantic: ник, пароль, email, длина текста |
| `app/deps.py` | Зависимости FastAPI: текущий пользователь, «только персонал», «только админ», лимиты |
| `app/limits.py` | Счётчики запросов (rate limit) |
| `app/levels.py` | Уровни и опыт (XP) |
| `app/errors.py` | `HttpError` и короткие `bad_request`, `not_found`… |
| `app/realtime.py` | Сервер Socket.IO и комнаты; через него HTTP-роуты рассылают события |
| `app/sockets.py` | Обработчики событий чата |
| `app/routes/*.py` | HTTP-эндпоинты: принимают запрос, проверяют pydantic-моделью, зовут сервис |
| `app/services/*.py` | Логика и SQL: `chat`, `games`, `groups`, `users`, `blocks`, `xp`, `reports`, `admin`, `geocode` |
| `app/migrate.py` | Применяет `migrations/*.sql` и заполняет справочники (города, интересы) |
| `scripts/create_admin.py` | Создаёт администратора из `ADMIN_*` в `.env` |
| `scripts/db_demo.py` | Прогоняет `demo.sql` через psql |
| `tests/` | pytest: 105 тестов на API, сокеты, безопасность и базу |

### Путь запроса

1. **`api_guard`** (middleware в `main.py`) для каждого `/api/*`:
   - лимит 600 запросов в минуту с IP;
   - для изменяющих запросов (всё, кроме GET/HEAD/OPTIONS) с заголовком `Origin` — только наш фронт, иначе 403
     (защита от CSRF; curl и тесты без `Origin` пропускаются, чужой cookie у них всё равно нет);
   - размер тела: до 50 КБ, аватарка до 200 КБ, chunked-тело без `Content-Length` — 411;
   - по cookie `sid` находит сессию и кладёт пользователя в `request.state.user`;
   - лимит 300 запросов в минуту на аккаунт.
2. **Роутер** проверяет тело pydantic-моделью. Ошибка превращается в
   `400 {"error": "Проверь введённые данные", "fields": {"title": "Минимум 3 символа"}}`.
3. **Зависимость** `current_user` отдаёт 401, если не вошёл; `staff_only` / `admin_only` отдают 404,
   чтобы обычный пользователь не узнал, что админка вообще есть.
4. **Сервис** выполняет SQL и проверяет права на конкретный объект: состоишь ли в чате, хозяин ли игры.
5. Ответ — JSON с ключами в **camelCase** (`startsAt`, `conversationId`), как ждёт фронт.
   Ошибки всегда в виде `{"error": "...", "fields"?: {...}}`.

### Эндпоинты

Все пути начинаются с `/api`. 🔒 — нужен вход, 🛡 — модератор или админ, 👑 — только админ.

**Вход** — `routes/auth.py`

| Метод | Путь | Ответ |
|---|---|---|
| POST | `/auth/register` | 201 `{user}`, ставит cookie |
| POST | `/auth/login` | `{user}`; 401 неверный пароль, 403 заблокирован |
| POST | `/auth/logout` | 204 |
| POST | `/auth/password` 🔒 | 204, выкидывает остальные устройства |
| POST | `/auth/logout-others` 🔒 | `{count}` |
| GET | `/auth/me` 🔒 | `{user}` |
| GET | `/auth/username-available?username=` | `{available, reason}` |

**Профиль** — `routes/me.py`, всё 🔒

| Метод | Путь | Ответ |
|---|---|---|
| PATCH | `/me/city` | `{user}` |
| PUT | `/me/interests` | `{user}`, от 1 до 12 интересов |
| POST | `/me/onboarding/complete` | `{user}`, +10 XP |
| PATCH | `/me` | `{user}`, поле `bio` до 300 символов |
| PUT | `/me/avatar` | `{user}`, тело — сырой JPEG |
| DELETE | `/me/avatar` | `{user}` |

**Игроки** — `routes/users.py`, всё 🔒

| Метод | Путь | Ответ |
|---|---|---|
| GET | `/users/suggested` | `{users}`, с общими интересами первыми |
| GET | `/users/search?q=` | `{users}` |
| GET | `/users/{id}/avatar` | картинка (если нет — прозрачный PNG) |
| GET | `/users/{username}` | `{user}` с `blockedByMe` |
| POST / DELETE | `/users/{id}/block` | 204 |

**Игры** — `routes/games.py`, всё 🔒

| Метод | Путь | Ответ |
|---|---|---|
| GET | `/games` | `{games}` в городе пользователя |
| GET | `/games/geocode?q=` | `{point}` — адрес → координаты (Nominatim) |
| POST | `/games` | 201 `{game}`, сразу создаётся чат игры |
| GET | `/games/{id}` | `{game}` |
| PUT | `/games/{id}` | `{game}`, только организатор |
| DELETE | `/games/{id}` | 204, только организатор |
| POST | `/games/{id}/join` | `{game}`; 409 если мест нет |
| POST | `/games/{id}/leave` | `{game}` |

**Группы** — `routes/groups.py`, всё 🔒: `GET /groups?q=`, `POST /groups` (201), `GET /groups/{id}`,
`POST /groups/{id}/join` (409 при повторе), `POST /groups/{id}/leave`, `DELETE /groups/{id}` (204, только владелец).

**Чаты** — `routes/conversations.py`, всё 🔒

| Метод | Путь | Ответ |
|---|---|---|
| GET | `/conversations` | `{conversations}` со счётчиками непрочитанных |
| POST | `/conversations/direct` | `{conversationId}` — открыть личку |
| GET | `/conversations/{id}` | `{conversation}` с участниками |
| GET | `/conversations/{id}/messages?before=&after=&limit=` | `{messages, hasMore}` |

**Прочее**: `POST /reports` 🔒 (201, жалоба на сообщение или игрока), `GET /cities` 🔒, `GET /interests` 🔒,
`GET /locations?cityId=` 🔒, `GET /health`. На `POST /conversations/direct` — не больше 30 новых диалогов в час,
на жалобы — 20 в час.

**Админка** — `routes/admin.py`

| Метод | Путь | Кто |
|---|---|---|
| GET | `/admin/users?q=` | 👑 |
| POST | `/admin/users/{id}/block`, `/unblock` | 👑 |
| PATCH | `/admin/users/{id}/role` | 👑, роль `user` или `moderator` |
| GET / DELETE | `/admin/games`, `/admin/games/{id}` | 🛡 |
| GET / DELETE | `/admin/groups`, `/admin/groups/{id}` | 🛡 |
| DELETE | `/admin/messages/{id}` | 🛡 |
| GET / POST / PUT / DELETE | `/admin/locations[/{id}]` | 🛡 |
| GET | `/admin/reports?status=open\|resolved` | 🛡 |
| POST | `/admin/reports/{id}/resolve` | 🛡 |

### Сокеты (чат в реальном времени)

`socketio.ASGIApp(sio, other_asgi_app=app)` — один сервер: путь `/socket.io` идёт в Socket.IO, остальное в FastAPI.

**Подключение** (`sockets.py: connect`): лимит 60 подключений в минуту с IP, проверка Origin, сессия
из той же cookie `sid`, не больше 20 вкладок на аккаунт. Потом сокет входит в комнаты и получает `ready`.

**Комнаты:** `conv:<id>` — каждый чат пользователя, `user:<id>` — все его вкладки,
`session:<id>` — одно устройство (чтобы выкинуть его при выходе или смене пароля).

| Клиент → сервер | Данные | Ответ (ack) |
|---|---|---|
| `message:send` | `{conversationId, body, clientId, replyToId?}` | `{ok, message}` |
| `message:react` | `{messageId, emoji}` | `{ok, reactions}` |
| `conversation:read` | `{conversationId, messageId}` | `{ok}` |
| `typing` | `{conversationId}` | — |
| `presence:get` | `[userId, …]` (до 500) | `{ok, online}` |

| Сервер → клиент | Когда |
|---|---|
| `ready` | подключение готово |
| `message:new` | новое сообщение в чате |
| `message:reactions` | изменились реакции |
| `message:deleted` | модератор удалил сообщение |
| `conversation:read` | кто-то прочитал до сообщения N |
| `conversation:removed` | игру или группу удалили — чат пропал |
| `typing` | собеседник печатает |
| `presence` | кто-то появился / пропал из сети |

Ошибка в обработчике отвечает `{ok: false, error: "..."}`. Лимиты на сокет: 20 сообщений и реакций за 10 секунд,
10 событий `typing` за 5 секунд.

### Безопасность

- **Пароли** — bcrypt (12 раундов), в отдельном потоке, чтобы не блокировать сервер. Если логина нет,
  всё равно сверяем с фиктивным хешем: по времени ответа нельзя узнать, есть ли аккаунт.
- **Сессии** — случайный токен в httpOnly-cookie, `SameSite=Lax`, в проде `Secure`. В базе лежит только
  sha256 от токена. Живёт 30 дней, просроченные удаляет процедура раз в час.
- **CSRF** — изменяющие запросы и сокеты проверяют `Origin`.
- **Чужие данные (IDOR)** — каждый сервис проверяет, что объект твой: чат — только участникам (иначе 404),
  игру меняет только организатор (403), группу удаляет только владелец. Личные переписки не видит даже админ.
- **SQL-инъекции** — только параметры `$1, $2`. Склеиваются в запрос лишь заранее написанные куски SQL из кода.
  Поиск экранирует `%` и `_`.
- **Перебор паролей** — 10 неудачных входов за 15 минут с IP и 5 на пару «логин + IP».
- **Спам** — лимиты на регистрацию, создание игр и групп (10 в час), сообщения, геокодер.
- **Заголовки** — CSP, `X-Frame-Options`, `nosniff`, HSTS — на всех ответах, включая 500.
- **Мусорный ввод** — id больше int4, ноль, отрицательные и нечисловые дают 400; символ `\x00` в тексте
  (Postgres его не хранит) тоже 400, а не 500. Пароль длиннее 72 байт при входе — просто «неверный пароль».
- **Сессии** — повторный вход с того же браузера удаляет старую сессию, а не копит «устройства».
- **`TRUST_PROXY`** — сколько прокси перед сервером. На Render `1`, иначе `X-Forwarded-For` можно подделать.

### Опыт и уровни

За онбординг +10 XP, создать игру +40, вступить в игру +15, создать группу +25, вступить в группу +5.
За создание платим не больше 3 раз в сутки. Каждое начисление — строка в `XpEvent` с уникальным ключом,
поэтому дважды за одно и то же не начислится. Уровни: Новичок (0), Любитель (50), Завсегдатай (150),
Знаток (300), Стратег (500), Мастер настолок (800), Гроссмейстер (1200). У модератора уровень 999, у админа «∞».

### Запуск и проверка

```bash
cd server
uv sync                                  # зависимости
uv run python -m app.migrate             # миграции + справочники
uv run uvicorn app.main:asgi --reload --port 4000
uv run pytest                            # тесты (база partiya_test)
uv run ruff check .                      # линтер
```

Тесты поднимают настоящий uvicorn в отдельном потоке и ходят в него по HTTP и WebSocket,
как браузер. База `partiya_test` пересоздаётся при каждом прогоне.

---

## Фронтенд и связка с бэкендом

**Стек:** React 18, Vite, react-router, socket.io-client, Leaflet + OpenStreetMap.

| Папка | Что там |
|---|---|
| `client/src/api/http.ts` | Обёртка над `fetch`: все запросы на `/api/...` с cookie, ошибки превращает в `ApiError(status, error, fields)` |
| `client/src/api/index.ts` | Все вызовы API по разделам: `authApi`, `gamesApi`, `chatApi`, `adminApi`… |
| `client/src/api/types.ts` | Типы ответов — те же поля, что отдаёт бэкенд |
| `client/src/auth/` | Кто вошёл; на любой 401 (кроме `/auth/*`) разлогинивает |
| `client/src/chat/` | Сокет, состояние чатов (reducer), очередь неотправленных сообщений |
| `client/src/pages/` | Экраны: игры, карта, группы, игроки, чаты, профиль, админка, онбординг |

**Как они связаны:**

- В разработке фронт на `:5173`, бэкенд на `:4000`. Vite проксирует `/api` и `/socket.io` на бэкенд
  (`client/vite.config.ts`), поэтому для браузера это один сайт и cookie работает без CORS.
- В проде фронт собирается в `client/dist`, и его отдаёт сам FastAPI. Любой путь не из `/api` получает
  `index.html` — дальше роутинг делает react-router.
- Ошибки валидации приходят в `fields`, и форма подсвечивает конкретное поле.
- Даты бэкенд отдаёт в ISO с поясом (`2026-12-12T12:38:00+00:00`), фронт показывает их в местном времени.

**Отправка сообщения:**

1. Фронт сразу рисует сообщение и генерит `clientId` (uuid).
2. Шлёт `message:send` и ждёт ack.
3. Сервер сохраняет. Уникальный индекс `(senderId, clientId)` не даёт создать дубль при повторной отправке.
4. Остальные участники получают `message:new`.
5. Нет ack за 10 секунд — у сообщения появляется «Повторить». Без сети сообщения ждут в очереди.
6. После переподключения фронт догружает пропущенное: `GET /conversations/{id}/messages?after=<последний id>`.

---

## База данных

PostgreSQL 17. Миграции — обычные SQL-файлы в `server/migrations/`, их применяет `app/migrate.py`
и запоминает в таблице `_migrations`. Если база раньше жила под Prisma, имена берутся из `_prisma_migrations`,
и старые миграции второй раз не выполняются.

### Таблицы

| Таблица | Поля | Связи |
|---|---|---|
| `User` | id, email, username, passwordHash, bio, xp, role, blockedAt, onboardingStep, createdAt, lastSeenAt, avatar (bytea), avatarVersion, cityId | cityId → City (SET NULL) |
| `Session` | id, tokenHash, userId, expiresAt, createdAt | userId → User (CASCADE) |
| `UserBlock` | blockerId, blockedId, createdAt | оба → User (CASCADE) |
| `City` | id, name, lat, lng | |
| `Interest` | id, slug, name | |
| `UserInterest` | userId, interestId | многие-ко-многим User ↔ Interest |
| `Location` | id, name, address, kind, description, lat, lng, rating, recommended, cityId | cityId → City (RESTRICT) |
| `Conversation` | id, type (direct/group/game), directKey, createdAt, lastMessageAt | |
| `ConversationMember` | conversationId, userId, role, lastReadMessageId, joinedAt | многие-ко-многим User ↔ Conversation |
| `Message` | id, conversationId, senderId, body, kind, clientId, createdAt, deletedAt, replyToId | → Conversation (CASCADE), → User (SET NULL), replyToId → Message (SET NULL) |
| `Reaction` | messageId, userId, emoji, createdAt | → Message, → User (CASCADE) |
| `Group` | id, name, searchName, description, createdAt, cityId, ownerId, conversationId | → City (SET NULL), → User (RESTRICT), → Conversation (CASCADE) |
| `Game` | id, title, gameName, description, place, placeLat, placeLng, startsAt, maxPlayers, createdAt, cityId, locationId, hostId, conversationId | → City (RESTRICT), → Location (SET NULL), → User (RESTRICT), → Conversation (CASCADE) |
| `XpEvent` | id, userId, reason, refId, amount, createdAt | → User (CASCADE) |
| `Report` | id, reporterId, reportedUserId, messageId, reason, status, createdAt, resolvedAt | → User (CASCADE), → Message (SET NULL) |

У каждой игры и группы свой чат (`Conversation`). Удалили чат — каскадом уходят игра, группа,
участники и сообщения. Участники игры — это участники её чата, отдельной таблицы нет.

### Что делает сама база

Всё это из миграции `20261206120000_sql_features.sql`, подробнее — в [DATABASE.md](DATABASE.md).

- **9 CHECK-ограничений**: ник по регулярке, `xp >= 0`, роль из списка, `maxPlayers` от 2 до 30,
  нельзя заблокировать себя, допустимые типы чатов, сообщений, площадок и статусов жалоб.
- **Триггер** `message_touch_conversation`: новое сообщение обновляет `lastMessageAt` у чата.
  Сервер этого сам не делает.
- **Функция** `unread_counts(user)` — непрочитанные во всех чатах одним запросом (её зовёт `GET /conversations`).
- **Процедура** `delete_expired_sessions()` — сервер вызывает её через `CALL` раз в час.
- **Рекурсивная функция** `reply_chain(message)` — цепочка ответов через `WITH RECURSIVE`.
- **Представления** `GameSeats` (свободные места в играх) и `PlayerRating` (`RANK()` по опыту внутри города).
- **Роль** `partiya_readonly` — только чтение справочников, игр, групп и представлений.
- **23 индекса** помимо 15 первичных ключей, из них 10 уникальных: `Game(cityId, startsAt)` под главный экран,
  `Message(senderId, clientId)` против дублей.

### Где в коде интересный SQL

- `services/chat.py: list_conversations` — `LEFT JOIN LATERAL` для собеседника в личке,
  `json_build_object` / `json_agg` для вложенных объектов, `ANY($1::int[])` для пачки последних сообщений.
- `services/games.py: join_game` — транзакция `SERIALIZABLE` через `db.serializable` (до трёх попыток при конфликте):
  двое не займут последнее место одновременно (проверено тестом с четырьмя параллельными запросами).
- `services/users.py: suggest_players` — `CROSS JOIN LATERAL` с общими интересами, сортировка по их количеству.
- `services/xp.py` — лимит начислений за сутки в той же транзакции, что и вставка.

---

## Вероятные вопросы преподавателя и ответы по коду

**1. Почему чистый SQL через asyncpg, а не ORM (SQLAlchemy)?**
Курс по базам данных, и хотелось, чтобы весь SQL был на виду: JOIN, LATERAL, `json_agg`, функции,
транзакции. ORM спрятал бы это за методами. asyncpg — самый быстрый асинхронный драйвер для Postgres,
и он сам работает с параметрами `$1, $2`. Все запросы лежат в `server/app/services/*.py`.

**2. Как устроен пул соединений и где он открывается/закрывается?**
`app/db.py: open_pool()` создаёт `asyncpg.create_pool` (от 1 до 10 соединений) и на каждом соединении
настраивает кодеки дат и JSON (`_setup`). Вызывается в `lifespan` в `app/main.py:47`: при старте открываем пул
и запускаем фоновые задачи, при остановке отменяем задачи и закрываем пул (`close_pool`). Запрос берёт
соединение из пула на время одного `fetch`, а `transaction()` держит одно соединение на всю транзакцию.

**3. Как защитились от SQL-инъекций?**
Данные пользователя всегда уходят параметрами: `db.fetch('... WHERE id = $1', game_id)`. Драйвер передаёт их
отдельно от текста запроса, и Postgres не исполняет их как SQL. Склеиваются только константы из кода
(`GAME_SELECT + " WHERE g.id = $2"`). Для поиска `like_pattern` в `db.py` экранирует `%` и `_`,
иначе `%` нашёл бы всех (это проверяет `test_percent_and_underscore_are_literal`).

**4. Что такое IDOR и где у вас от него защита?**
IDOR — когда подставляешь чужой id в URL и получаешь чужие данные. У нас права проверяет сервис:
- чат читает только участник, иначе 404: `chat.py: assert_member`, `assert_can_read`;
- игру меняет только организатор, иначе 403: `games.py: update_game`;
- группу удаляет только владелец: `groups.py: delete_own_group`;
- даже отметка «прочитано» через сокет проверяет участие: `chat.py: mark_read`;
- реакция и жалоба ищут сообщение сразу с `JOIN "ConversationMember"`: на чужое и несуществующее
  сообщение ответ одинаковый (`chat.py: toggle_reaction`, `reports.py: create_report`).
Для чатов и сообщений отвечаем 404, а не 403, чтобы перебором нельзя было узнать, что существует.

**5. Как работает авторизация? Почему не JWT?**
При входе `security.py: create_session` генерирует случайный токен (`secrets.token_urlsafe(32)`),
отдаёт его в httpOnly-cookie `sid`, а в таблицу `Session` кладёт только sha256 от него. Middleware
`api_guard` (`main.py:95`) на каждый запрос находит сессию (`find_session`). JWT нельзя отозвать
до истечения срока, а у нас выход, смена пароля и блокировка админом сразу удаляют строку сессии,
и человек вылетает.

**6. Как хранятся пароли и почему bcrypt в `to_thread`?**
bcrypt с солью, 12 раундов (`security.py: hash_password`). Это медленно (~0,2 с) специально, чтобы перебор
был дорогим. Сервер асинхронный: если считать bcrypt прямо в event loop, все остальные запросы встанут.
Поэтому `asyncio.to_thread`. Если логина нет, всё равно сверяем с фиктивным хешем, чтобы по времени
ответа нельзя было понять, существует ли аккаунт.

**7. Как защищены от перебора пароля и спама?**
`app/limits.py: RateLimit` — счётчик в памяти «ключ → количество за окно». Вход: 10 неудач за 15 минут
с IP и 5 на пару «логин + IP» (`routes/auth.py`). Только по логину нельзя: тогда любой заблокировал бы вход
чужому аккаунту. Ещё есть общий лимит на API (600/мин с IP), 10 игр и групп в час, 30 новых диалогов и 20 жалоб в час,
20 сообщений и реакций за 10 секунд на сокет. Минус: счётчики живут в памяти, при нескольких серверах нужен Redis.

**8. Как работает валидация? Что видит пользователь при ошибке?**
Тело описано pydantic-моделью (`GameIn` в `routes/games.py`, `RegisterIn` в `routes/auth.py`). FastAPI сам
проверяет типы и длины, а свои правила (ник, пароль) — в `app/validation.py`. Обработчик
`RequestValidationError` в `main.py:172` переводит ошибки на русский и отдаёт
`{"error": "...", "fields": {"title": "Минимум 3 символа"}}`. Фронт подсвечивает это поле.

**9. Как устроены сокеты: комнаты, события, авторизация?**
python-socketio смонтирован вместе с FastAPI: `asgi = socketio.ASGIApp(sio, other_asgi_app=app)` (`main.py:220`).
При подключении (`sockets.py: connect`) читаем ту же cookie `sid` и проверяем сессию. Сокет входит в комнаты
`conv:<id>` (каждый его чат), `user:<id>` и `session:<id>`. Сообщение отправляется в `conv:<id>`, и его получают все
открытые вкладки участников. Комната `session:<id>` нужна, чтобы при выходе выкинуть одно устройство.

**10. Что будет при обрыве связи и реконнекте? Не появятся ли дубли?**
Клиент генерирует для сообщения `clientId` (uuid). В базе уникальный индекс `(senderId, clientId)`, поэтому
повторная отправка не создаёт вторую строку: `send_message` в `chat.py` ловит `UniqueViolation` и возвращает
уже сохранённое сообщение. После переподключения клиент просит пропущенное:
`GET /conversations/{id}/messages?after=<последний id>`. Это проверяют тесты в `tests/test_chat.py`.

**11. Что если двое одновременно займут последнее место в игре?**
`games.py: join_game` считает игроков и вставляет участника в транзакции `SERIALIZABLE`. Postgres видит,
что две транзакции прочитали одно и то же и обе пишут, и одну откатывает с `SerializationError`.
`db.serializable` в `db.py` повторяет такую транзакцию до трёх раз — на второй попытке человек
уже видит актуальное число мест. Если и третья сорвалась — отвечаем 409. Тест `test_concurrent_joins_do_not_overflow_game` шлёт
4 запроса параллельно на одно место: проходит ровно один.

**12. Расскажите про структуру таблиц и связи.**
15 таблиц в 3НФ. Центр — `Conversation`: у каждой игры и группы свой чат. Участники игры — строки
`ConversationMember` её чата, отдельная таблица не нужна. Многие-ко-многим: `UserInterest`,
`ConversationMember`. `ON DELETE` выбран по смыслу: удалили чат — CASCADE уносит игру, сообщения и участников;
удалили площадку — у игры `locationId` становится NULL (SET NULL); нельзя удалить пользователя, у которого есть
игры (RESTRICT). Подробная таблица — выше, в разделе «База данных».

**13. Какие индексы и зачем?**
23 индекса помимо первичных ключей, 10 из них уникальные. `Game(cityId, startsAt)` — главный экран «игры в моём городе с сегодняшнего дня»,
`EXPLAIN` в `demo.sql` показывает этот индекс (там перед ним `SET LOCAL enable_seqscan = off`: на паре
строк Postgres честно выбрал бы полный проход — так и надо, индекс нужен на больших таблицах). `Message(conversationId, id)` — постраничная загрузка
истории. Уникальные индексы держат правила: один ник, одна личка на пару (`directKey`), один и тот же опыт
нельзя получить дважды (`XpEvent(userId, reason, refId)`).

**14. Что делает сама база, а не код?**
CHECK-ограничения (ник по регулярке, `maxPlayers` 2–30 и т. д.), триггер `message_touch_conversation`
(обновляет `lastMessageAt`), функция `unread_counts` (её вызывает `chat.py: unread_counts`), процедура
`delete_expired_sessions` (сервер вызывает её через `CALL` раз в час), представления `GameSeats` и `PlayerRating`.
Всё это в `migrations/20261206120000_sql_features.sql`, тесты — в `tests/test_db.py`.

**15. Как вы это тестировали?**
`tests/conftest.py` пересоздаёт базу `partiya_test`, накатывает миграции и поднимает настоящий uvicorn
в отдельном потоке. Тесты ходят в него через httpx и socketio-клиент, как браузер. 105 тестов: вход и лимиты,
чаты и сокеты, онлайн-статус, модерация, гонки при вступлении, ограничения базы, IDOR и мусорный ввод
(`tests/test_security.py`). Запуск: `cd server && uv run pytest`.
