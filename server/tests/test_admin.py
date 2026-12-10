from tests.helpers import api, register, set_role


def with_role(role: str, prefix: str | None = None):
    u = register(prefix or role)
    set_role(u.id, role)
    return u


def group_with_message(sockets):
    owner = register("owner")
    group = api("POST", "/api/groups", owner.cookie, json={"name": "Под модерацией"}).json()["group"]
    s = sockets.open(owner.cookie)
    ack = s.send(group["conversationId"], "спам спам спам")
    return owner, group, s, ack["message"]["id"]


def test_staff_levels():
    admin = with_role("admin")
    mod = with_role("moderator")
    a = api("GET", "/api/auth/me", admin.cookie).json()["user"]
    m = api("GET", "/api/auth/me", mod.cookie).json()["user"]
    assert a["role"] == "admin" and a["level"]["level"] is None and a["level"]["title"] == "Администратор"
    assert m["role"] == "moderator" and m["level"]["level"] == 999 and m["level"]["title"] == "Модератор"


def test_admin_hidden_from_regular_user():
    u = register("plain")
    assert api("GET", "/api/admin/users", u.cookie).status_code == 404
    assert api("GET", "/api/admin/games", u.cookie).status_code == 404


def test_moderator_reads_group_chat_but_cannot_write(sockets):
    _, group, _, _ = group_with_message(sockets)
    mod = with_role("moderator")
    conv = api("GET", f"/api/conversations/{group['conversationId']}", mod.cookie)
    assert conv.status_code == 200
    assert conv.json()["conversation"]["isMember"] is False
    msgs = api("GET", f"/api/conversations/{group['conversationId']}/messages", mod.cookie)
    assert len(msgs.json()["messages"]) > 0

    s = sockets.open(mod.cookie)
    assert s.send(group["conversationId"], "я модератор")["ok"] is False


def test_staff_cannot_see_direct_messages():
    a = register("a")
    b = register("b")
    conv = api("POST", "/api/conversations/direct", a.cookie, json={"userId": b.id}).json()["conversationId"]
    admin = with_role("admin")
    assert api("GET", f"/api/conversations/{conv}/messages", admin.cookie).status_code == 404


def test_moderator_deletes_message(sockets):
    _, group, s, message_id = group_with_message(sockets)
    mod = with_role("moderator")

    assert api("DELETE", f"/api/admin/messages/{message_id}", mod.cookie).status_code == 204
    assert s.wait("message:deleted")["messageId"] == message_id

    msgs = api("GET", f"/api/conversations/{group['conversationId']}/messages", mod.cookie).json()["messages"]
    msg = next(m for m in msgs if m["id"] == message_id)
    assert msg["deleted"] is True and msg["body"] == ""


def test_moderator_deletes_group(sockets):
    owner, group, s, _ = group_with_message(sockets)
    mod = with_role("moderator")

    assert api("DELETE", f"/api/admin/groups/{group['id']}", mod.cookie).status_code == 204
    assert s.wait("conversation:removed")["conversationId"] == group["conversationId"]
    assert api("GET", f"/api/conversations/{group['conversationId']}", owner.cookie).status_code == 404


def test_only_admin_blocks_and_assigns_roles():
    mod = with_role("moderator")
    u = register("victim")
    assert api("GET", "/api/admin/users", mod.cookie).status_code == 404
    assert api("POST", f"/api/admin/users/{u.id}/block", mod.cookie).status_code == 404
    assert api("PATCH", f"/api/admin/users/{u.id}/role", mod.cookie, json={"role": "moderator"}).status_code == 404


def test_block_kicks_socket_and_login(sockets):
    admin = with_role("admin")
    u = register("banned")
    s = sockets.open(u.cookie)

    assert api("POST", f"/api/admin/users/{u.id}/block", admin.cookie).status_code == 200
    assert s.disconnected.wait(5)
    assert api("GET", "/api/auth/me", u.cookie).status_code == 401
    assert api("POST", "/api/auth/login", json={"login": u.username, "password": "secret123"}).status_code == 403
    found = api("GET", "/api/users/search", admin.cookie, params={"q": u.username}).json()
    assert found["users"] == []

    assert api("POST", f"/api/admin/users/{u.id}/unblock", admin.cookie).status_code == 200
    assert api("POST", "/api/auth/login", json={"login": u.username, "password": "secret123"}).status_code == 200


def test_underscore_in_search_is_literal():
    admin = with_role("admin", "adm_s")
    # ники вида zq_12345_1 и zqx_12345_2 — LIKE 'zq_' без экранирования нашёл бы оба
    register("zq")
    register("zqx")
    resp = api("GET", "/api/admin/users", admin.cookie, params={"q": "zq_"})
    names = [u["username"] for u in resp.json()["users"]]
    assert names
    assert all(n.startswith("zq_") for n in names)


def test_assign_moderator_admin_untouchable():
    admin = with_role("admin")
    other = with_role("admin", "admin2")
    u = register("future_mod")

    resp = api("PATCH", f"/api/admin/users/{u.id}/role", admin.cookie, json={"role": "moderator"})
    assert resp.status_code == 200
    assert resp.json()["user"]["role"] == "moderator"
    assert resp.json()["user"]["level"]["level"] == 999
    assert api("GET", "/api/admin/games", u.cookie).status_code == 200

    assert api("POST", f"/api/admin/users/{other.id}/block", admin.cookie).status_code == 400
    assert api("PATCH", f"/api/admin/users/{u.id}/role", admin.cookie, json={"role": "admin"}).status_code == 400
