from tests.helpers import api, new_city, register, set_city, set_role, tomorrow


def group_chat(sockets):
    owner = register("owner")
    guest = register("guest")
    group = api("POST", "/api/groups", owner.cookie, json={"name": "Реакции"}).json()["group"]
    assert api("POST", f"/api/groups/{group['id']}/join", guest.cookie).status_code == 200
    return owner, guest, group, sockets.open(owner.cookie), sockets.open(guest.cookie)


def test_reply_and_reactions(sockets):
    _, _, group, s1, s2 = group_chat(sockets)
    first = s1.send(group["conversationId"], "Кто в субботу?")
    reply = s2.send(group["conversationId"], "Я!", reply_to=first["message"]["id"])
    assert reply["message"]["replyTo"]["id"] == first["message"]["id"]
    assert reply["message"]["replyTo"]["body"] == "Кто в субботу?"

    ack = s2.call("message:react", {"messageId": first["message"]["id"], "emoji": "🎲"})
    assert ack["ok"] is True
    seen = s1.wait("message:reactions")
    assert len(seen["reactions"]) == 1 and seen["reactions"][0]["emoji"] == "🎲"

    off = s2.call("message:react", {"messageId": first["message"]["id"], "emoji": "🎲"})
    assert off["reactions"] == []
    bad = s2.call("message:react", {"messageId": first["message"]["id"], "emoji": "💩"})
    assert bad["ok"] is False


def test_emoji_counts_as_one_char(sockets):
    _, _, group, s1, _ = group_chat(sockets)
    assert s1.send(group["conversationId"], "🎲" * 1500)["ok"] is True


def test_report_message_and_resolve(sockets):
    _, guest, group, s1, _ = group_chat(sockets)
    msg = s1.send(group["conversationId"], "спам")["message"]
    outsider = register("outsider")
    assert (
        api("POST", "/api/reports", outsider.cookie, json={"messageId": msg["id"], "reason": "спам"}).status_code == 404
    )

    assert (
        api("POST", "/api/reports", guest.cookie, json={"messageId": msg["id"], "reason": "реклама"}).status_code == 201
    )
    assert (
        api("POST", "/api/reports", guest.cookie, json={"messageId": msg["id"], "reason": "реклама"}).status_code == 409
    )

    mod = register("moderator")
    set_role(mod.id, "moderator")
    reports = api("GET", "/api/admin/reports", mod.cookie).json()["reports"]
    report = next(r for r in reports if r["message"] and r["message"]["id"] == msg["id"])
    assert report["reason"] == "реклама"
    assert report["message"]["body"] == "спам" and report["message"]["isDirect"] is False

    assert api("POST", f"/api/admin/reports/{report['id']}/resolve", mod.cookie).status_code == 204
    still_open = api("GET", "/api/admin/reports", mod.cookie).json()["reports"]
    assert all(r["id"] != report["id"] for r in still_open)


def test_report_user_and_reports_hidden_from_users():
    a = register("a")
    b = register("b")
    assert api("POST", "/api/reports", a.cookie, json={"userId": b.id, "reason": "грубит"}).status_code == 201
    assert api("POST", "/api/reports", a.cookie, json={"userId": a.id, "reason": "сам себя"}).status_code == 400
    assert api("GET", "/api/admin/reports", a.cookie).status_code == 404


def test_moderator_adds_location():
    mod = register("moderator")
    set_role(mod.id, "moderator")
    player = register("player")
    city = new_city("Площадкоград", 43, 76)
    set_city(player.cookie, city["id"])

    assert api("POST", "/api/admin/locations", player.cookie, json={}).status_code == 404
    bad = api(
        "POST",
        "/api/admin/locations",
        mod.cookie,
        json={"name": "X", "kind": "club", "lat": 1, "lng": 1, "cityId": city["id"]},
    )
    assert bad.status_code == 400

    payload = {
        "name": "Фишка",
        "address": "Абая 52",
        "kind": "anticafe",
        "lat": 43.24,
        "lng": 76.9,
        "recommended": True,
        "cityId": city["id"],
    }
    created = api("POST", "/api/admin/locations", mod.cookie, json=payload)
    assert created.status_code == 201
    location = created.json()["location"]
    assert location["city"]["id"] == city["id"]

    visible = api("GET", "/api/locations", player.cookie).json()["locations"]
    assert location["id"] in [loc["id"] for loc in visible]

    game = api(
        "POST",
        "/api/games",
        player.cookie,
        json={"title": "В Фишке", "startsAt": tomorrow(), "maxPlayers": 4, "locationId": location["id"]},
    ).json()["game"]
    assert game["location"]["name"] == "Фишка"

    edit = api("PUT", f"/api/admin/locations/{location['id']}", mod.cookie, json={**payload, "name": "Фишка 2"})
    assert edit.status_code == 200
    assert api("DELETE", f"/api/admin/locations/{location['id']}", mod.cookie).status_code == 204
    assert api("GET", f"/api/games/{game['id']}", player.cookie).json()["game"]["location"] is None


def test_avatar_upload_and_delete():
    u = register("photo")
    other = register("viewer")
    jpeg = bytes([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4])

    empty = api("GET", f"/api/users/{u.id}/avatar", other.cookie)
    assert empty.status_code == 200 and "image/png" in empty.headers["content-type"]

    not_image = api("PUT", "/api/me/avatar", u.cookie, content=b"not an image", headers={"content-type": "image/jpeg"})
    assert not_image.status_code == 400
    up = api("PUT", "/api/me/avatar", u.cookie, content=jpeg, headers={"content-type": "image/jpeg"})
    assert up.status_code == 200
    assert up.json()["user"]["avatarVersion"] == 1
    assert up.json()["user"]["hasAvatar"] is True

    got = api("GET", f"/api/users/{u.id}/avatar", other.cookie)
    assert "image/jpeg" in got.headers["content-type"]
    assert got.content == jpeg

    assert api("DELETE", "/api/me/avatar", u.cookie).status_code == 200
    gone = api("GET", f"/api/users/{u.id}/avatar", other.cookie)
    assert "image/png" in gone.headers["content-type"]


def test_too_big_body_rejected():
    u = register("big")
    resp = api("PATCH", "/api/me", u.cookie, json={"bio": "x" * 60_000})
    assert resp.status_code == 413


def test_group_visible_by_link_without_joining():
    owner = register("inviter")
    friend = register("friend")
    group = api("POST", "/api/groups", owner.cookie, json={"name": "Позвали друга"}).json()["group"]
    resp = api("GET", f"/api/groups/{group['id']}", friend.cookie)
    assert resp.status_code == 200
    assert resp.json()["group"]["name"] == "Позвали друга"
    assert resp.json()["group"]["joined"] is False


def test_chunked_body_rejected():
    u = register("chunk")

    def body():
        yield b'{"bio": "x"}'

    resp = api("PATCH", "/api/me", u.cookie, content=body(), headers={"content-type": "application/json"})
    assert resp.status_code == 411


def test_game_date_without_timezone_is_utc():
    host = register("host")
    set_city(host.cookie, new_city()["id"])
    naive = tomorrow().replace("+00:00", "")
    resp = api("POST", "/api/games", host.cookie, json={"title": "Без пояса", "startsAt": naive, "maxPlayers": 4})
    assert resp.status_code == 201
