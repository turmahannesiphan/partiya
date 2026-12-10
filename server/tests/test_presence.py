import time

from tests.helpers import api, register


def dialog():
    alice = register("alice")
    bob = register("bob")
    assert api("POST", "/api/conversations/direct", alice.cookie, json={"userId": bob.id}).status_code == 200
    return alice, bob


def test_peer_sees_user_go_offline(sockets):
    alice, bob = dialog()
    b = sockets.open(bob.cookie)
    a = sockets.open(alice.cookie)

    a.close()
    event = b.wait("presence", lambda e: e["userId"] == alice.id and not e["online"])
    assert event["online"] is False


def test_second_tab_keeps_user_online(sockets):
    alice, bob = dialog()
    b = sockets.open(bob.cookie)
    a1 = sockets.open(alice.cookie)
    sockets.open(alice.cookie)

    a1.close()
    time.sleep(0.3)
    offline = [d for name, d in b.received if name == "presence" and d["userId"] == alice.id and not d["online"]]
    assert offline == []

    assert b.call("presence:get", [alice.id])["online"] == [alice.id]


def test_presence_get_hides_strangers(sockets):
    stranger = register("stranger")
    spy = register("spy")
    sockets.open(stranger.cookie)
    s = sockets.open(spy.cookie)

    resp = s.call("presence:get", [stranger.id])
    assert resp["ok"] is True
    assert resp["online"] == []


def test_peer_sees_user_come_online(sockets):
    alice, bob = dialog()
    b = sockets.open(bob.cookie)
    sockets.open(alice.cookie)
    event = b.wait("presence", lambda e: e["userId"] == alice.id)
    assert event["online"] is True
