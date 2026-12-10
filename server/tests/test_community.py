import uuid
from concurrent.futures import ThreadPoolExecutor

from tests.helpers import api, new_city, register, set_city, sql, tomorrow


def xp_of(cookie: str) -> int:
    return api("GET", "/api/auth/me", cookie).json()["user"]["level"]["xp"]


def in_parallel(*calls):
    with ThreadPoolExecutor(len(calls)) as pool:
        return [f.result() for f in [pool.submit(c) for c in calls]]


def new_group(cookie: str, name: str) -> dict:
    resp = api("POST", "/api/groups", cookie, json={"name": name})
    assert resp.status_code == 201
    return resp.json()["group"]


def test_double_click_join_group():
    owner = register("owner")
    fan = register("fan")
    group = new_group(owner.cookie, "Гонщики")

    responses = in_parallel(*[lambda: api("POST", f"/api/groups/{group['id']}/join", fan.cookie)] * 3)
    assert sorted(r.status_code for r in responses) == [200, 409, 409]


def test_leave_group():
    owner = register("owner")
    fan = register("fan")
    group = new_group(owner.cookie, "Проходной двор")
    assert api("POST", f"/api/groups/{group['id']}/join", fan.cookie).status_code == 200

    left = api("POST", f"/api/groups/{group['id']}/leave", fan.cookie)
    assert left.status_code == 200
    assert left.json()["group"]["joined"] is False
    assert left.json()["group"]["membersCount"] == 1
    assert api("POST", f"/api/groups/{group['id']}/leave", fan.cookie).status_code == 400
    assert api("POST", f"/api/groups/{group['id']}/leave", owner.cookie).status_code == 400

    messages = api("GET", f"/api/conversations/{group['conversationId']}/messages", owner.cookie).json()["messages"]
    assert messages[-1]["kind"] == "system"
    assert messages[-1]["body"] == f"{fan.username} покидает группу"


def test_cyrillic_search_ignores_case_and_yo():
    owner = register("owner")
    tag = uuid.uuid4().hex[:6]
    new_group(owner.cookie, f"Ёлочные Настольщики {tag}")

    for q in (f"настольщики {tag}", f"НАСТОЛЬЩИКИ {tag}", "елочные"):
        names = [g["name"] for g in api("GET", "/api/groups", owner.cookie, params={"q": q}).json()["groups"]]
        assert f"Ёлочные Настольщики {tag}" in names


def test_owner_deletes_group_member_cannot():
    owner = register("owner")
    member = register("member")
    group = new_group(owner.cookie, "На удаление")
    api("POST", f"/api/groups/{group['id']}/join", member.cookie)
    assert api("DELETE", f"/api/groups/{group['id']}", member.cookie).status_code == 403
    assert api("DELETE", f"/api/groups/{group['id']}", owner.cookie).status_code == 204
    assert api("GET", f"/api/conversations/{group['conversationId']}", member.cookie).status_code == 404


def test_percent_and_underscore_are_literal():
    u = register("like")
    new_group(u.cookie, "Обычная группа")
    assert api("GET", "/api/groups", u.cookie, params={"q": "%"}).json()["groups"] == []
    assert api("GET", "/api/users/search", u.cookie, params={"q": "%%"}).json()["users"] == []


def test_group_xp_limited_to_three_per_day():
    u = register("farmer")
    before = xp_of(u.cookie)
    for i in range(5):
        new_group(u.cookie, f"Ферма {i}")
    assert xp_of(u.cookie) - before == 3 * 25


def test_concurrent_joins_do_not_overflow_game():
    host = register("host")
    players = [register("p") for _ in range(4)]
    city = new_city()
    for u in (host, *players):
        set_city(u.cookie, city["id"])
    game = api(
        "POST", "/api/games", host.cookie, json={"title": "Последнее место", "startsAt": tomorrow(), "maxPlayers": 2}
    )
    game_id = game.json()["game"]["id"]

    responses = in_parallel(*[lambda p=p: api("POST", f"/api/games/{game_id}/join", p.cookie) for p in players])
    statuses = [r.status_code for r in responses]
    assert statuses.count(200) == 1
    assert statuses.count(409) == 3
    assert api("GET", f"/api/games/{game_id}", host.cookie).json()["game"]["playersCount"] == 2


def test_host_edits_and_cancels_game():
    host = register("host")
    other = register("other")
    city = new_city()
    set_city(host.cookie, city["id"])
    set_city(other.cookie, city["id"])
    starts_at = tomorrow()
    resp = api(
        "POST",
        "/api/games",
        host.cookie,
        json={"title": "Ваншот", "place": "Абая 52", "startsAt": starts_at, "maxPlayers": 4},
    )
    game = resp.json()["game"]
    assert game["place"] == "Абая 52"
    assert api("POST", f"/api/games/{game['id']}/join", other.cookie).status_code == 200

    edit = {"title": "Ваншот 2", "place": "Сатпаева 10", "startsAt": starts_at, "maxPlayers": 5}
    assert api("PUT", f"/api/games/{game['id']}", other.cookie, json=edit).status_code == 403
    too_small = api("PUT", f"/api/games/{game['id']}", host.cookie, json={**edit, "maxPlayers": 1})
    assert too_small.status_code == 400
    assert too_small.json()["fields"]["maxPlayers"]
    updated = api("PUT", f"/api/games/{game['id']}", host.cookie, json=edit)
    assert updated.status_code == 200
    assert {k: updated.json()["game"][k] for k in ("title", "place", "maxPlayers")} == {
        "title": "Ваншот 2",
        "place": "Сатпаева 10",
        "maxPlayers": 5,
    }

    assert api("DELETE", f"/api/games/{game['id']}", other.cookie).status_code == 403
    assert api("DELETE", f"/api/games/{game['id']}", host.cookie).status_code == 204
    assert api("GET", f"/api/games/{game['id']}", host.cookie).status_code == 404


def test_game_points_on_map():
    host = register("host")
    city = new_city()
    set_city(host.cookie, city["id"])

    def create(**extra):
        resp = api(
            "POST",
            "/api/games",
            host.cookie,
            json={"title": "На карте", "startsAt": tomorrow(), "maxPlayers": 4, **extra},
        )
        assert resp.status_code == 201
        return resp.json()["game"]

    with_point = create(place="PlatformA, пр. Абылай хана, 125", placeLat=43.2469, placeLng=76.9417)
    assert with_point["point"] == {"lat": 43.2469, "lng": 76.9417}
    assert create(placeLat=43.2, placeLng=76.9)["point"] is None

    club = sql(
        """INSERT INTO "Location" (name, address, kind, lat, lng, "cityId")
           VALUES ('Клуб', 'Абая 1', 'club', 10, 20, $1) RETURNING id""",
        city["id"],
    )[0]
    moved = api(
        "PUT",
        f"/api/games/{with_point['id']}",
        host.cookie,
        json={
            "title": "На карте",
            "startsAt": tomorrow(),
            "maxPlayers": 4,
            "locationId": club["id"],
            "placeLat": 1,
            "placeLng": 2,
        },
    )
    assert moved.status_code == 200
    assert moved.json()["game"]["point"] == {"lat": 10, "lng": 20}
    assert moved.json()["game"]["place"] == ""


def test_game_validation_messages():
    host = register("host")
    set_city(host.cookie, new_city()["id"])
    resp = api("POST", "/api/games", host.cookie, json={"title": "ab", "startsAt": tomorrow(), "maxPlayers": 100})
    assert resp.status_code == 400
    assert resp.json()["fields"] == {"title": "Минимум 3 символа", "maxPlayers": "Не больше 30"}
