"""То, что живёт в самой базе (миграция sql_features), а не в коде сервера."""

import uuid

import asyncpg
import pytest

from tests.helpers import api, new_city, register, set_city, sql, tomorrow


def new_game(cookie: str, city_id: int, max_players: int = 4) -> dict:
    set_city(cookie, city_id)
    resp = api(
        "POST", "/api/games", cookie, json={"title": "Каркассон", "startsAt": tomorrow(), "maxPlayers": max_players}
    )
    assert resp.status_code == 201
    return resp.json()["game"]


# $1 — id игры или пользователя, смотря что меняем
@pytest.mark.parametrize(
    ("target", "query", "constraint"),
    [
        ("game", 'UPDATE "Game" SET "maxPlayers" = 100 WHERE id = $1', "Game_maxPlayers_check"),
        ("user", "UPDATE \"User\" SET username = 'Капс И Пробелы' WHERE id = $1", "User_username_check"),
        ("user", 'UPDATE "User" SET xp = -5 WHERE id = $1', "User_xp_check"),
        ("user", "UPDATE \"User\" SET role = 'superadmin' WHERE id = $1", "User_role_check"),
        ("user", 'INSERT INTO "UserBlock" ("blockerId", "blockedId") VALUES ($1, $1)', "UserBlock_not_self_check"),
    ],
)
def test_check_constraints(target, query, constraint):
    # база сама не пропустит то, что не пропустил бы сервер, — даже если писать в неё напрямую
    u = register("chk")
    game = new_game(u.cookie, new_city()["id"])
    with pytest.raises(asyncpg.CheckViolationError, match=constraint):
        sql(query, game["id"] if target == "game" else u.id)


def test_trigger_updates_last_message_at():
    u = register("trg")
    game = new_game(u.cookie, new_city()["id"])
    msg = sql(
        """INSERT INTO "Message" ("conversationId", body, kind, "createdAt")
           VALUES ($1, 'проверка', 'system', now() + interval '1 minute') RETURNING "createdAt" """,
        game["conversationId"],
    )[0]
    conv = sql('SELECT "lastMessageAt" FROM "Conversation" WHERE id = $1', game["conversationId"])[0]
    assert conv["lastMessageAt"] == msg["createdAt"]


def test_game_seats_view():
    city = new_city()
    host = register("seat")
    guest = register("seat")
    game = new_game(host.cookie, city["id"], 5)
    set_city(guest.cookie, city["id"])
    assert api("POST", f"/api/games/{game['id']}/join", guest.cookie).status_code == 200

    row = sql('SELECT players, "freeSeats" FROM "GameSeats" WHERE "gameId" = $1', game["id"])[0]
    assert row == {"players": 2, "freeSeats": 3}


def test_player_rating_rank_within_city():
    city = new_city("Рейтингград")
    users = []
    for xp in (100, 300, 100):
        u = register("rank")
        sql('UPDATE "User" SET xp = $2, "cityId" = $3 WHERE id = $1', u.id, xp, city["id"])
        users.append(u.id)
    rows = sql(
        'SELECT "userId", "cityRank" FROM "PlayerRating" WHERE city = $1 ORDER BY "cityRank", "userId"',
        city["name"],
    )
    assert [(r["userId"], r["cityRank"]) for r in rows] == [(users[1], 1), (users[0], 2), (users[2], 2)]


def test_reply_chain_is_recursive():
    u = register("reply")
    game = new_game(u.cookie, new_city()["id"])
    conv = game["conversationId"]
    insert = (
        'INSERT INTO "Message" ("conversationId", "senderId", body, "replyToId") VALUES ($1, $2, $3, $4) RETURNING id'
    )
    first = sql(insert, conv, u.id, "Во что играем?", None)[0]["id"]
    second = sql(insert, conv, u.id, "Каркассон", first)[0]["id"]
    third = sql(insert, conv, u.id, "Беру дополнение", second)[0]["id"]

    chain = sql("SELECT depth, body FROM reply_chain($1)", third)
    assert chain == [
        {"depth": 0, "body": "Беру дополнение"},
        {"depth": 1, "body": "Каркассон"},
        {"depth": 2, "body": "Во что играем?"},
    ]


def test_delete_expired_sessions_procedure():
    u = register("sess")
    sql(
        """INSERT INTO "Session" ("userId", "tokenHash", "expiresAt") VALUES ($1, $2, now() - interval '1 second')""",
        u.id,
        str(uuid.uuid4()),
    )
    sql("CALL delete_expired_sessions()")
    left = sql('SELECT "expiresAt" > now() AS alive FROM "Session" WHERE "userId" = $1', u.id)
    assert left == [{"alive": True}]
