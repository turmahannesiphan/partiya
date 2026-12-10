import uuid

from tests.helpers import api, new_city, register, sql


def test_onboarding_steps_in_order():
    city = new_city("Онбордград")
    slug = f"onb-{uuid.uuid4()}"
    interest = sql('INSERT INTO "Interest" (slug, name) VALUES ($1, $1) RETURNING id', slug)[0]
    u = register("onb")

    def step():
        return api("GET", "/api/auth/me", u.cookie).json()["user"]["onboardingStep"]

    assert api("POST", "/api/me/onboarding/complete", u.cookie).status_code == 400

    assert api("PATCH", "/api/me/city", u.cookie, json={"cityId": city["id"]}).status_code == 200
    assert step() == "interests"
    assert api("POST", "/api/me/onboarding/complete", u.cookie).status_code == 400

    assert api("PUT", "/api/me/interests", u.cookie, json={"interestIds": []}).status_code == 400
    assert api("PUT", "/api/me/interests", u.cookie, json={"interestIds": [interest["id"]]}).status_code == 200
    assert step() == "tutorial"

    xp_before = api("GET", "/api/auth/me", u.cookie).json()["user"]["level"]["xp"]
    done = api("POST", "/api/me/onboarding/complete", u.cookie)
    assert done.status_code == 200
    assert done.json()["user"]["onboardingStep"] == "done"
    assert done.json()["user"]["level"]["xp"] - xp_before == 10

    # смена города потом не возвращает в онбординг
    api("PATCH", "/api/me/city", u.cookie, json={"cityId": city["id"]})
    assert step() == "done"


def test_unknown_city_and_interest_rejected():
    city = new_city("Онбордград")
    u = register("onb_bad")
    assert api("PATCH", "/api/me/city", u.cookie, json={"cityId": 999999}).status_code == 400
    assert api("PATCH", "/api/me/city", u.cookie, json={"cityId": city["id"]}).status_code == 200
    assert api("PUT", "/api/me/interests", u.cookie, json={"interestIds": [999999]}).status_code == 400


def test_bio_update_and_limit():
    u = register("bio")
    ok = api("PATCH", "/api/me", u.cookie, json={"bio": "  Люблю евро  "})
    assert ok.json()["user"]["bio"] == "Люблю евро"
    too_long = api("PATCH", "/api/me", u.cookie, json={"bio": "x" * 301})
    assert too_long.status_code == 400
    assert too_long.json()["fields"]["bio"] == "Максимум 300 символов"
