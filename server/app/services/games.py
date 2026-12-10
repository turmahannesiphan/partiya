import asyncio
import logging
from datetime import timedelta
from zoneinfo import ZoneInfo

from app import db, realtime
from app.errors import bad_request, conflict, forbidden, not_found
from app.services.chat import delete_conversation, post_system_message, remove_member
from app.services.geocode import geocode
from app.services.xp import award_xp

log = logging.getLogger(__name__)

# $1 — кто смотрит: от него зависит флаг joined
GAME_SELECT = """
    SELECT
        g.id, g.title, g."gameName", g.description, g.place, g."placeLat", g."placeLng",
        g."startsAt", g."maxPlayers", g."conversationId", g."hostId", g."cityId",
        json_build_object('id', h.id, 'username', h.username) AS host,
        json_build_object('id', c.id, 'name', c.name) AS city,
        CASE WHEN l.id IS NULL THEN NULL
             ELSE json_build_object('id', l.id, 'name', l.name, 'address', l.address, 'lat', l.lat, 'lng', l.lng)
        END AS location,
        (SELECT count(*) FROM "ConversationMember" cm WHERE cm."conversationId" = g."conversationId")::int
            AS "playersCount",
        EXISTS (
            SELECT 1 FROM "ConversationMember" cm
            WHERE cm."conversationId" = g."conversationId" AND cm."userId" = $1
        ) AS joined
    FROM "Game" g
    JOIN "User" h ON h.id = g."hostId"
    JOIN "City" c ON c.id = g."cityId"
    LEFT JOIN "Location" l ON l.id = g."locationId"
"""


def to_game(row: dict) -> dict:
    # где ставить метку на карте: площадка из списка или своё место
    point = None
    if row["location"]:
        point = {"lat": row["location"]["lat"], "lng": row["location"]["lng"]}
    elif row["placeLat"] is not None and row["placeLng"] is not None:
        point = {"lat": row["placeLat"], "lng": row["placeLng"]}

    return {
        "id": row["id"],
        "title": row["title"],
        "gameName": row["gameName"],
        "description": row["description"],
        "place": row["place"],
        "startsAt": row["startsAt"],
        "maxPlayers": row["maxPlayers"],
        "playersCount": row["playersCount"],
        "host": row["host"],
        "location": row["location"],
        "city": row["city"],
        "point": point,
        "joined": row["joined"],
        # id чата отдаём всегда: доступ проверяет сам чат, а модерации он нужен без вступления
        "conversationId": row["conversationId"],
    }


async def list_games(user_id: int, city_id: int | None) -> list[dict]:
    # показываем и те, что начались пару часов назад — партия ещё идёт
    rows = await db.fetch(
        GAME_SELECT
        + """
        WHERE ($2::int IS NULL OR g."cityId" = $2) AND g."startsAt" >= $3
        ORDER BY g."startsAt"
        LIMIT 100
        """,
        user_id,
        city_id,
        db.now() - timedelta(hours=3),
    )
    return [to_game(r) for r in rows]


async def get_game(user_id: int, game_id: int) -> dict:
    row = await db.fetchrow(GAME_SELECT + " WHERE g.id = $2", user_id, game_id)
    if not row:
        raise not_found("Игра не найдена")
    return to_game(row)


# Точку, которую поставил организатор, сохраняем сразу. Если её нет — ищем по адресу
# уже после ответа: Nominatim бывает медленным, а на карте игра может появиться и через пару секунд
def place_point(data) -> tuple[float | None, float | None]:
    if data.locationId or not data.place or data.placeLat is None or data.placeLng is None:
        return None, None
    return data.placeLat, data.placeLng


_background: set[asyncio.Task] = set()


def find_point_later(game_id: int, data, city_id: int):
    if data.locationId or not data.place or data.placeLat is not None:
        return

    async def run():
        try:
            city = await db.fetchrow('SELECT lat, lng FROM "City" WHERE id = $1', city_id)
            point = await geocode(data.place, city)
            if point:
                # место могли поменять, пока искали — тогда эта точка уже не про него
                await db.execute(
                    'UPDATE "Game" SET "placeLat" = $3, "placeLng" = $4 WHERE id = $1 AND place = $2',
                    game_id,
                    data.place,
                    point["lat"],
                    point["lng"],
                )
        except Exception:
            log.exception("game point lookup failed")

    task = asyncio.create_task(run())
    # держим ссылку, иначе задачу может собрать сборщик мусора
    _background.add(task)
    task.add_done_callback(_background.discard)


async def _location_city(location_id: int) -> int:
    city_id = await db.fetchval('SELECT "cityId" FROM "Location" WHERE id = $1', location_id)
    if not city_id:
        raise bad_request("Локация не найдена", {"locationId": "Такой локации нет"})
    return city_id


def _check_future(starts_at):
    if starts_at < db.now():
        raise bad_request("Игра не может быть в прошлом", {"startsAt": "Выбери дату в будущем"})


async def create_game(user_id: int, data) -> dict:
    _check_future(data.startsAt)

    city_id = await db.fetchval('SELECT "cityId" FROM "User" WHERE id = $1', user_id)
    if data.locationId:
        city_id = await _location_city(data.locationId)
    if not city_id:
        raise bad_request("Сначала выбери город в профиле")

    lat, lng = place_point(data)
    # у каждой игры свой чат: создаём его, организатора и саму игру в одной транзакции
    async with db.transaction() as conn:
        conversation_id = await conn.fetchval("INSERT INTO \"Conversation\" (type) VALUES ('game') RETURNING id")
        await conn.execute(
            'INSERT INTO "ConversationMember" ("conversationId", "userId", role) VALUES ($1, $2, \'owner\')',
            conversation_id,
            user_id,
        )
        game_id = await conn.fetchval(
            """
            INSERT INTO "Game" (title, "gameName", description, place, "placeLat", "placeLng",
                                "startsAt", "maxPlayers", "locationId", "cityId", "hostId", "conversationId")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
            RETURNING id
            """,
            data.title,
            data.gameName,
            data.description,
            "" if data.locationId else data.place,
            lat,
            lng,
            data.startsAt,
            data.maxPlayers,
            data.locationId,
            city_id,
            user_id,
            conversation_id,
        )

    await realtime.join_conversation([user_id], conversation_id)
    find_point_later(game_id, data, city_id)
    await award_xp(user_id, "createGame", game_id)
    return await get_game(user_id, game_id)


async def _find_game(game_id: int) -> dict:
    game = await db.fetchrow('SELECT * FROM "Game" WHERE id = $1', game_id)
    if not game:
        raise not_found("Игра не найдена")
    return game


async def join_game(user_id: int, username: str, game_id: int) -> dict:
    game = await _find_game(game_id)
    if game["startsAt"] < db.now():
        raise bad_request("Игра уже началась")
    conversation_id = game["conversationId"]

    # Проверка мест и вставка в одной serializable-транзакции: при обычном
    # Read Committed двое могли бы одновременно занять последнее место
    async def take_seat(conn):
        already = await conn.fetchval(
            'SELECT 1 FROM "ConversationMember" WHERE "conversationId" = $1 AND "userId" = $2',
            conversation_id,
            user_id,
        )
        if already:
            raise conflict("Ты уже в этой игре")

        players = await conn.fetchval(
            'SELECT count(*) FROM "ConversationMember" WHERE "conversationId" = $1',
            conversation_id,
        )
        if players >= game["maxPlayers"]:
            raise conflict("Мест больше нет")

        await conn.execute(
            'INSERT INTO "ConversationMember" ("conversationId", "userId") VALUES ($1, $2)',
            conversation_id,
            user_id,
        )

    try:
        await db.serializable(take_seat)
    except db.UniqueViolation:
        raise conflict("Ты уже в этой игре") from None
    except db.WriteConflict:
        raise conflict("Кто-то вступил одновременно с тобой, попробуй ещё раз") from None

    await realtime.join_conversation([user_id], conversation_id)
    await award_xp(user_id, "joinGame", game_id)
    await post_system_message(conversation_id, f"{username} присоединяется к игре")
    return await get_game(user_id, game_id)


async def leave_game(user_id: int, username: str, game_id: int) -> dict:
    game = await _find_game(game_id)
    if game["hostId"] == user_id:
        raise bad_request("Организатор не может выйти из своей игры")

    left = await remove_member(user_id, game["conversationId"], f"{username} выходит из игры")
    if not left:
        raise bad_request("Ты не участвуешь в этой игре")
    return await get_game(user_id, game_id)


async def _hosted_game(user_id: int, game_id: int) -> dict:
    game = await _find_game(game_id)
    if game["hostId"] != user_id:
        raise forbidden("Менять игру может только организатор")
    return game


MONTHS = [
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
]  # fmt: skip


def format_when(starts_at) -> str:
    local = starts_at.astimezone(ZoneInfo("Asia/Almaty"))
    return f"{local.day} {MONTHS[local.month - 1]} в {local:%H:%M}"


async def update_game(user_id: int, game_id: int, data) -> dict:
    game = await _hosted_game(user_id, game_id)
    _check_future(data.startsAt)

    players = await db.fetchval(
        'SELECT count(*) FROM "ConversationMember" WHERE "conversationId" = $1',
        game["conversationId"],
    )
    if data.maxPlayers < players:
        raise bad_request("Мест меньше, чем уже записалось", {"maxPlayers": f"Уже записались {players}"})

    city_id = game["cityId"]
    if data.locationId:
        city_id = await _location_city(data.locationId)

    lat, lng = place_point(data)
    await db.execute(
        """
        UPDATE "Game" SET
            title = $2, "gameName" = $3, description = $4, place = $5, "placeLat" = $6, "placeLng" = $7,
            "startsAt" = $8, "maxPlayers" = $9, "locationId" = $10, "cityId" = $11
        WHERE id = $1
        """,
        game_id,
        data.title,
        data.gameName,
        data.description,
        "" if data.locationId else data.place,
        lat,
        lng,
        data.startsAt,
        data.maxPlayers,
        data.locationId,
        city_id,
    )
    find_point_later(game_id, data, city_id)

    if game["startsAt"] != data.startsAt:
        await post_system_message(game["conversationId"], f"Организатор перенёс игру на {format_when(data.startsAt)}")
    else:
        await post_system_message(game["conversationId"], "Организатор обновил детали игры")
    return await get_game(user_id, game_id)


async def cancel_game(user_id: int, game_id: int):
    game = await _hosted_game(user_id, game_id)
    await delete_conversation(game["conversationId"])


# Игры, созданные до появления точек (или когда поиск адреса не ответил), — ищем им место
# при запуске сервера. По одной в секунду, так что для пары десятков игр это фоном
async def backfill_game_points():
    games = await db.fetch(
        """
        SELECT g.id, g.place, c.lat, c.lng
        FROM "Game" g JOIN "City" c ON c.id = g."cityId"
        WHERE g."locationId" IS NULL AND g.place <> '' AND g."placeLat" IS NULL AND g."startsAt" >= $1
        LIMIT 30
        """,
        db.now(),
    )
    for g in games:
        point = await geocode(g["place"], {"lat": g["lat"], "lng": g["lng"]})
        if point:
            await db.execute(
                'UPDATE "Game" SET "placeLat" = $2, "placeLng" = $3 WHERE id = $1',
                g["id"],
                point["lat"],
                point["lng"],
            )
