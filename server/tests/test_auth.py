from tests.helpers import api, register, sql


def test_passwords_must_match():
    resp = api(
        "POST",
        "/api/auth/register",
        json={"email": "x@test.local", "username": "mismatch", "password": "secret123", "passwordConfirm": "secret124"},
    )
    assert resp.status_code == 400
    assert resp.json()["fields"]["passwordConfirm"] == "Пароли не совпадают"


def test_weak_password_rejected():
    resp = api(
        "POST",
        "/api/auth/register",
        json={"email": "y@test.local", "username": "weakpass", "password": "12345678", "passwordConfirm": "12345678"},
    )
    assert resp.status_code == 400
    assert "password" in resp.json()["fields"]


def test_password_stored_as_bcrypt_session_as_sha256():
    u = register()
    row = sql('SELECT "passwordHash" FROM "User" WHERE id = $1', u.id)[0]
    assert "secret123" not in row["passwordHash"]
    assert row["passwordHash"].startswith(("$2a$", "$2b$", "$2y$"))

    token = u.cookie.split("=", 1)[1]
    session = sql('SELECT "tokenHash" FROM "Session" WHERE "userId" = $1', u.id)[0]
    assert session["tokenHash"] != token
    assert len(session["tokenHash"]) == 64


def test_httponly_cookie_and_onboarding_starts_with_city():
    resp = api(
        "POST",
        "/api/auth/register",
        json={
            "email": "fresh@test.local",
            "username": "fresh_user",
            "password": "secret123",
            "passwordConfirm": "secret123",
        },
    )
    assert resp.status_code == 201
    assert "httponly" in resp.headers["set-cookie"].lower()
    user = resp.json()["user"]
    assert user["onboardingStep"] == "city"
    assert "passwordHash" not in user


def test_username_taken():
    u = register()
    resp = api(
        "POST",
        "/api/auth/register",
        json={
            "email": "other@test.local",
            "username": u.username,
            "password": "secret123",
            "passwordConfirm": "secret123",
        },
    )
    assert resp.status_code == 409
    assert "username" in resp.json()["fields"]


def test_login_by_username_and_email_same_error_for_wrong_data():
    u = register()
    assert api("POST", "/api/auth/login", json={"login": u.username, "password": "secret123"}).status_code == 200
    assert (
        api("POST", "/api/auth/login", json={"login": f"{u.username}@test.local", "password": "secret123"}).status_code
        == 200
    )

    wrong_pass = api("POST", "/api/auth/login", json={"login": u.username, "password": "nope12345"})
    no_user = api("POST", "/api/auth/login", json={"login": "ghost_user", "password": "nope12345"})
    assert wrong_pass.status_code == no_user.status_code == 401
    assert wrong_pass.json()["error"] == no_user.json()["error"]


def test_logout_kills_session():
    u = register()
    assert api("GET", "/api/auth/me", u.cookie).status_code == 200
    assert api("POST", "/api/auth/logout", u.cookie).status_code == 204
    assert api("GET", "/api/auth/me", u.cookie).status_code == 401


def login_cookie(username: str, password: str = "secret123") -> str:
    resp = api("POST", "/api/auth/login", json={"login": username, "password": password})
    assert resp.status_code == 200
    return resp.headers["set-cookie"].split(";")[0]


def test_change_password_needs_current_and_logs_out_other_devices():
    u = register()
    other_device = login_cookie(u.username)

    wrong = api(
        "POST",
        "/api/auth/password",
        u.cookie,
        json={"currentPassword": "nope12345", "password": "newsecret1", "passwordConfirm": "newsecret1"},
    )
    assert wrong.status_code == 400
    assert "currentPassword" in wrong.json()["fields"]

    ok = api(
        "POST",
        "/api/auth/password",
        u.cookie,
        json={"currentPassword": "secret123", "password": "newsecret1", "passwordConfirm": "newsecret1"},
    )
    assert ok.status_code == 204

    assert api("GET", "/api/auth/me", u.cookie).status_code == 200
    assert api("GET", "/api/auth/me", other_device).status_code == 401
    assert api("POST", "/api/auth/login", json={"login": u.username, "password": "secret123"}).status_code == 401
    assert api("POST", "/api/auth/login", json={"login": u.username, "password": "newsecret1"}).status_code == 200


def test_logout_others_keeps_current_device():
    u = register()
    other_device = login_cookie(u.username)

    resp = api("POST", "/api/auth/logout-others", u.cookie)
    assert resp.status_code == 200
    assert resp.json()["count"] == 1
    assert api("GET", "/api/auth/me", u.cookie).status_code == 200
    assert api("GET", "/api/auth/me", other_device).status_code == 401


def test_username_available():
    u = register()
    taken = api("GET", "/api/auth/username-available", params={"username": u.username}).json()
    assert taken == {"available": False, "reason": "Этот ник уже занят"}
    bad = api("GET", "/api/auth/username-available", params={"username": "Плохой ник"}).json()
    assert bad["available"] is False
    free = api("GET", "/api/auth/username-available", params={"username": "free_nick_42"}).json()
    assert free == {"available": True, "reason": None}


def test_foreign_origin_rejected_for_changes():
    u = register("csrf")
    resp = api("PATCH", "/api/me", u.cookie, json={"bio": "hacked"}, headers={"origin": "https://evil.example"})
    assert resp.status_code == 403


def test_security_headers():
    resp = api("GET", "/api/health")
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert "frame-ancestors 'self'" in resp.headers["content-security-policy"]
