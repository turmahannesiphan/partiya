import uuid

import pytest
import socketio

from tests.helpers import Sock, api, new_city, register, set_city, tomorrow


def dialog():
    alice = register("alice")
    bob = register("bob")
    resp = api("POST", "/api/conversations/direct", alice.cookie, json={"userId": bob.id})
    assert resp.status_code == 200
    return alice, bob, resp.json()["conversationId"]


def bodies(resp) -> list[str]:
    return [m["body"] for m in resp.json()["messages"]]


def test_message_delivered_in_realtime_and_saved(sockets):
    alice, bob, conv = dialog()
    a = sockets.open(alice.cookie)
    b = sockets.open(bob.cookie)

    ack = a.send(conv, "Привет! Сыграем в Каркассон?")
    assert ack["ok"] is True

    msg = b.wait("message:new")
    assert msg["body"] == "Привет! Сыграем в Каркассон?"
    assert msg["sender"]["id"] == alice.id

    history = api("GET", f"/api/conversations/{conv}/messages", bob.cookie)
    assert history.status_code == 200
    assert len(history.json()["messages"]) == 1


def test_resend_with_same_client_id_is_not_duplicated(sockets):
    alice, _, conv = dialog()
    a = sockets.open(alice.cookie)
    client_id = str(uuid.uuid4())

    first = a.send(conv, "один раз", client_id)
    second = a.send(conv, "один раз", client_id)
    assert second["message"]["id"] == first["message"]["id"]
    assert len(api("GET", f"/api/conversations/{conv}/messages", alice.cookie).json()["messages"]) == 1


def test_stranger_cannot_read_or_write(sockets):
    _, _, conv = dialog()
    eve = register("eve")
    e = sockets.open(eve.cookie)

    assert e.send(conv, "я тут")["ok"] is False
    assert api("GET", f"/api/conversations/{conv}/messages", eve.cookie).status_code == 404
    assert api("GET", f"/api/conversations/{conv}", eve.cookie).status_code == 404


def test_socket_without_session_refused():
    with pytest.raises(socketio.exceptions.ConnectionError):
        Sock("sid=fake")


def test_socket_from_foreign_site_refused_even_with_cookie():
    u = register("victim")
    with pytest.raises(socketio.exceptions.ConnectionError):
        Sock(u.cookie, origin="https://evil.example")


def test_unread_counted_and_reset_by_read_event(sockets):
    alice, bob, conv = dialog()
    a = sockets.open(alice.cookie)
    b = sockets.open(bob.cookie)

    a.send(conv, "раз")
    last = a.send(conv, "два")

    convs = api("GET", "/api/conversations", bob.cookie).json()["conversations"]
    assert convs[0]["unread"] == 2

    ack = b.call("conversation:read", {"conversationId": conv, "messageId": last["message"]["id"]})
    assert ack["ok"] is True
    assert a.wait("conversation:read")["userId"] == bob.id

    convs = api("GET", "/api/conversations", bob.cookie).json()["conversations"]
    assert convs[0]["unread"] == 0


def test_pagination_before_and_after(sockets):
    alice, _, conv = dialog()
    a = sockets.open(alice.cookie)
    ids = [a.send(conv, f"msg {i}")["message"]["id"] for i in range(7)]

    page = api("GET", f"/api/conversations/{conv}/messages?limit=3", alice.cookie)
    assert bodies(page) == ["msg 4", "msg 5", "msg 6"]
    assert page.json()["hasMore"] is True

    older = api("GET", f"/api/conversations/{conv}/messages?limit=3&before={ids[4]}", alice.cookie)
    assert bodies(older) == ["msg 1", "msg 2", "msg 3"]

    missed = api("GET", f"/api/conversations/{conv}/messages?after={ids[4]}", alice.cookie)
    assert bodies(missed) == ["msg 5", "msg 6"]


def test_joined_player_gets_game_chat_messages(sockets):
    host = register("host")
    player = register("player")
    city = new_city()
    for u in (host, player):
        set_city(u.cookie, city["id"])

    created = api(
        "POST", "/api/games", host.cookie, json={"title": "Тестовая партия", "startsAt": tomorrow(), "maxPlayers": 2}
    )
    assert created.status_code == 201
    game = created.json()["game"]

    h = sockets.open(host.cookie)
    p = sockets.open(player.cookie)

    assert api("POST", f"/api/games/{game['id']}/join", player.cookie).status_code == 200
    assert h.wait("message:new")["kind"] == "system"

    h.send(game["conversationId"], "Жду в 19:00")
    assert p.wait("message:new", lambda m: m["kind"] == "text")["body"] == "Жду в 19:00"

    # мест было 2 — третий не влезет
    extra = register("extra")
    assert api("POST", f"/api/games/{game['id']}/join", extra.cookie).status_code == 409


def test_personal_block(sockets):
    olga = register("olga")
    pest = register("pest")
    conv = api("POST", "/api/conversations/direct", pest.cookie, json={"userId": olga.id}).json()["conversationId"]

    assert api("POST", f"/api/users/{pest.id}/block", olga.cookie).status_code == 204

    s = sockets.open(pest.cookie)
    assert s.send(conv, "ау")["ok"] is False
    assert api("POST", "/api/conversations/direct", pest.cookie, json={"userId": olga.id}).status_code == 403
    found = api("GET", "/api/users/search", pest.cookie, params={"q": olga.username}).json()
    assert found["users"] == []
    assert api("GET", f"/api/users/{olga.username}", pest.cookie).status_code == 404

    conversation = api("GET", f"/api/conversations/{conv}", olga.cookie).json()["conversation"]
    assert conversation["block"] == "me"

    assert api("DELETE", f"/api/users/{pest.id}/block", olga.cookie).status_code == 204
    assert s.send(conv, "привет")["ok"] is True


def test_conversation_list_shape(sockets):
    alice, bob, conv = dialog()
    sockets.open(alice.cookie).send(conv, "привет")
    item = api("GET", "/api/conversations", bob.cookie).json()["conversations"][0]
    assert item["title"] == alice.username
    assert item["peer"]["id"] == alice.id
    assert item["lastMessage"]["body"] == "привет"
    assert item["lastMessageAt"].endswith("+00:00")
    assert set(item) == {
        "id", "type", "title", "peer", "groupId", "gameId", "gameStartsAt", "memberCount",
        "lastMessage", "lastMessageAt", "lastReadMessageId", "unread",
    }  # fmt: skip


def test_stranger_cannot_mark_read(sockets):
    alice, _, conv = dialog()
    message_id = sockets.open(alice.cookie).send(conv, "секрет")["message"]["id"]
    eve = sockets.open(register("eve").cookie)
    ack = eve.call("conversation:read", {"conversationId": conv, "messageId": message_id})
    assert ack == {"ok": False, "error": "Чат не найден"}
