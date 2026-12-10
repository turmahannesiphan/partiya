from contextlib import contextmanager

import pytest

from app.routes import auth
from tests.helpers import api, register, sql


def login_cookie(username: str, cookie: str | None = None) -> str:
    resp = api("POST", "/api/auth/login", cookie, json={"login": username, "password": "secret123"})
    assert resp.status_code == 200
    return resp.headers["set-cookie"].split(";")[0]


@contextmanager
def real_limit(limit, value: int):
    # в тестах лимиты подняты до 1000; сервер крутится в этом же процессе, так что можно вернуть боевой
    saved, limit.limit = limit.limit, value
    limit.hits.clear()
    try:
        yield
    finally:
        limit.limit = saved
        limit.hits.clear()


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "/api/games/3000000000", None),
        ("GET", "/api/users/9999999999/avatar", None),
        ("GET", "/api/conversations/1/messages?before=3000000000", None),
        ("PATCH", "/api/me/city", {"cityId": 3000000000}),
        ("PUT", "/api/me/interests", {"interestIds": [3000000000]}),
        ("POST", "/api/conversations/direct", {"userId": 3000000000}),
        ("GET", "/api/games/0", None),
        ("GET", "/api/games/-5", None),
        ("GET", "/api/games/abc", None),
    ],
)
def test_bad_ids_are_400_not_500(method, path, body):
    u = register("ids")
    assert api(method, path, u.cookie, json=body).status_code == 400


def test_huge_id_over_socket(sockets):
    s = sockets.open(register("ids").cookie)
    ack = s.call("conversation:read", {"conversationId": 3000000000, "messageId": 1})
    assert ack == {"ok": False, "error": "Некорректные данные"}


def test_nul_byte_is_400(sockets):
    u = register("nul")
    assert api("PATCH", "/api/me", u.cookie, json={"bio": "x\u0000y"}).status_code == 400
    assert api("POST", "/api/auth/login", json={"login": "a\u0000b", "password": "secret123"}).status_code == 400
    group = api("POST", "/api/groups", u.cookie, json={"name": "Нулевая"}).json()["group"]
    ack = sockets.open(u.cookie).send(group["conversationId"], "при\u0000вет")
    assert ack == {"ok": False, "error": "Некорректные данные"}


def test_too_long_password_on_login_is_401():
    u = register("long")
    resp = api("POST", "/api/auth/login", json={"login": u.username, "password": "ж" * 50})
    assert resp.status_code == 401


def test_logout_disconnects_socket_of_this_session(sockets):
    u = register("bye")
    s = sockets.open(u.cookie)
    assert api("POST", "/api/auth/logout", u.cookie).status_code == 204
    assert s.disconnected.wait(5)


def test_password_change_disconnects_other_devices_only(sockets):
    u = register("pwd")
    other = login_cookie(u.username)
    mine, theirs = sockets.open(u.cookie), sockets.open(other)

    resp = api(
        "POST",
        "/api/auth/password",
        u.cookie,
        json={"currentPassword": "secret123", "password": "newsecret1", "passwordConfirm": "newsecret1"},
    )
    assert resp.status_code == 204
    assert theirs.disconnected.wait(5)
    assert not mine.disconnected.is_set()


def test_relogin_replaces_old_session():
    u = register("relogin")
    before = sql('SELECT count(*) AS n FROM "Session" WHERE "userId" = $1', u.id)[0]["n"]
    login_cookie(u.username, u.cookie)
    after = sql('SELECT count(*) AS n FROM "Session" WHERE "userId" = $1', u.id)[0]["n"]
    assert after == before
    assert api("GET", "/api/auth/me", u.cookie).status_code == 401


def test_expired_session_rejected():
    u = register("old")
    sql('UPDATE "Session" SET "expiresAt" = now() - interval \'1 second\' WHERE "userId" = $1', u.id)
    assert api("GET", "/api/auth/me", u.cookie).status_code == 401


def test_login_lockout_counts_only_failures():
    u = register("lock")
    with real_limit(auth.account_login_limit, 5):
        wrong = {"login": u.username, "password": "wrong1234"}
        for _ in range(5):
            assert api("POST", "/api/auth/login", json=wrong).status_code == 401
        blocked = api("POST", "/api/auth/login", json={"login": u.username, "password": "secret123"})
        assert blocked.status_code == 429


@pytest.mark.parametrize("method", ["POST", "PUT", "DELETE"])
def test_foreign_origin_rejected_for_every_method(method):
    u = register("csrf")
    resp = api(method, "/api/me/avatar", u.cookie, headers={"origin": "https://evil.example"})
    assert resp.status_code == 403


def test_null_origin_rejected():
    u = register("csrf")
    resp = api("PATCH", "/api/me", u.cookie, json={"bio": "x"}, headers={"origin": "null"})
    assert resp.status_code == 403


def test_stranger_gets_same_answer_for_foreign_and_missing_message(sockets):
    owner = register("owner")
    group = api("POST", "/api/groups", owner.cookie, json={"name": "Закрытая"}).json()["group"]
    real_id = sockets.open(owner.cookie).send(group["conversationId"], "секрет")["message"]["id"]

    stranger = register("stranger")
    s = sockets.open(stranger.cookie)
    foreign = s.call("message:react", {"messageId": real_id, "emoji": "🎲"})
    missing = s.call("message:react", {"messageId": 2_000_000_000, "emoji": "🎲"})
    assert foreign == missing == {"ok": False, "error": "Сообщение не найдено"}

    report = api("POST", "/api/reports", stranger.cookie, json={"messageId": real_id, "reason": "спам"})
    nothing = api("POST", "/api/reports", stranger.cookie, json={"messageId": 2_000_000_000, "reason": "спам"})
    assert report.status_code == nothing.status_code == 404
    assert report.json() == nothing.json()


def test_reply_to_message_from_other_chat_rejected(sockets):
    owner = register("owner")
    first = api("POST", "/api/groups", owner.cookie, json={"name": "Первая"}).json()["group"]
    second = api("POST", "/api/groups", owner.cookie, json={"name": "Вторая"}).json()["group"]
    s = sockets.open(owner.cookie)
    other_id = s.send(first["conversationId"], "там")["message"]["id"]
    assert s.send(second["conversationId"], "тут", reply_to=other_id)["ok"] is False


def test_staff_cannot_delete_direct_message(sockets):
    a = register("a")
    b = register("b")
    conv = api("POST", "/api/conversations/direct", a.cookie, json={"userId": b.id}).json()["conversationId"]
    message_id = sockets.open(a.cookie).send(conv, "личное")["message"]["id"]
    admin = register("boss")
    sql("UPDATE \"User\" SET role = 'admin' WHERE id = $1", admin.id)
    assert api("DELETE", f"/api/admin/messages/{message_id}", admin.cookie).status_code == 404


def test_avatar_hidden_from_who_i_blocked_and_banned():
    jpeg = bytes([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3])
    owner = register("pic")
    viewer = register("viewer")
    api("PUT", "/api/me/avatar", owner.cookie, content=jpeg, headers={"content-type": "image/jpeg"})
    assert api("GET", f"/api/users/{owner.id}/avatar", viewer.cookie).content == jpeg

    assert api("POST", f"/api/users/{viewer.id}/block", owner.cookie).status_code == 204
    assert "image/png" in api("GET", f"/api/users/{owner.id}/avatar", viewer.cookie).headers["content-type"]

    api("DELETE", f"/api/users/{viewer.id}/block", owner.cookie)
    sql('UPDATE "User" SET "blockedAt" = now() WHERE id = $1', owner.id)
    assert "image/png" in api("GET", f"/api/users/{owner.id}/avatar", viewer.cookie).headers["content-type"]


def test_avatar_too_big_and_wrong_type():
    u = register("bigpic")
    big = bytes([0xFF, 0xD8, 0xFF]) + b"0" * (200 * 1024 + 1)
    as_jpeg, as_png = {"content-type": "image/jpeg"}, {"content-type": "image/png"}
    assert api("PUT", "/api/me/avatar", u.cookie, content=big, headers=as_jpeg).status_code == 413
    jpeg = bytes([0xFF, 0xD8, 0xFF, 0xE0])
    assert api("PUT", "/api/me/avatar", u.cookie, content=jpeg, headers=as_png).status_code == 400


def test_host_and_owner_cannot_leave():
    host = register("host")
    group = api("POST", "/api/groups", host.cookie, json={"name": "Без хозяина нельзя"}).json()["group"]
    assert api("POST", f"/api/groups/{group['id']}/leave", host.cookie).status_code == 400


def test_cannot_open_direct_with_self():
    u = register("self")
    assert api("POST", "/api/conversations/direct", u.cookie, json={"userId": u.id}).status_code == 400
