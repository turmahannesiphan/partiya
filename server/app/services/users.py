from app import db
from app.errors import not_found
from app.levels import level_info
from app.services.blocks import NOT_BLOCKED, block_between

# passwordHash и email наружу не уходят — поля всегда перечислены явно
PUBLIC_FIELDS = """
    u.id, u.username, u.bio, u.xp, u.role, u."avatarVersion",
    CASE WHEN c.id IS NULL THEN NULL ELSE json_build_object('id', c.id, 'name', c.name) END AS city,
    COALESCE(
        (SELECT json_agg(json_build_object('id', i.id, 'slug', i.slug, 'name', i.name) ORDER BY i.id)
         FROM "UserInterest" ui JOIN "Interest" i ON i.id = ui."interestId"
         WHERE ui."userId" = u.id),
        '[]'
    ) AS interests
"""
PUBLIC_FROM = 'FROM "User" u LEFT JOIN "City" c ON c.id = u."cityId"'


def to_public_user(row: dict) -> dict:
    return {
        "id": row["id"],
        "username": row["username"],
        "bio": row["bio"],
        "avatarVersion": row["avatarVersion"],
        "city": row["city"],
        "interests": row["interests"],
        "role": row["role"],
        "level": level_info(row["xp"], row["role"]),
    }


async def get_me(user_id: int) -> dict:
    row = await db.fetchrow(
        f"""
        SELECT {PUBLIC_FIELDS}, u.email, u."onboardingStep", u.avatar IS NOT NULL AS "hasAvatar"
        {PUBLIC_FROM}
        WHERE u.id = $1
        """,
        user_id,
    )
    if not row:
        raise not_found("Пользователь не найден")
    return {
        **to_public_user(row),
        "email": row["email"],
        "onboardingStep": row["onboardingStep"],
        "hasAvatar": row["hasAvatar"],
    }


async def get_profile(viewer_id: int, username: str) -> dict:
    row = await db.fetchrow(
        f'SELECT {PUBLIC_FIELDS} {PUBLIC_FROM} WHERE u.username = $1 AND u."blockedAt" IS NULL',
        username,
    )
    if not row:
        raise not_found("Пользователь не найден")
    block = await block_between(viewer_id, row["id"])
    if block == "peer":
        raise not_found("Пользователь не найден")
    return {**to_public_user(row), "blockedByMe": block == "me"}


# Игроки из того же города: сначала те, у кого больше общих интересов, потом кто недавно заходил
async def suggest_players(user_id: int) -> list[dict]:
    city_id = await db.fetchval('SELECT "cityId" FROM "User" WHERE id = $1', user_id)
    if not city_id:
        return []

    rows = await db.fetch(
        f"""
        SELECT {PUBLIC_FIELDS}, common.ids AS common
        {PUBLIC_FROM}
        CROSS JOIN LATERAL (
            SELECT COALESCE(array_agg(ui."interestId" ORDER BY ui."interestId"), '{{}}') AS ids
            FROM "UserInterest" ui
            WHERE ui."userId" = u.id
              AND ui."interestId" IN (SELECT "interestId" FROM "UserInterest" WHERE "userId" = $1)
        ) common
        WHERE u."cityId" = $2 AND u.id <> $1
          AND u."onboardingStep" = 'done' AND u."blockedAt" IS NULL
          AND {NOT_BLOCKED}
        ORDER BY cardinality(common.ids) DESC, u."lastSeenAt" DESC
        LIMIT 50
        """,
        user_id,
        city_id,
    )
    return [{**to_public_user(r), "commonInterests": r["common"]} for r in rows]


async def search_users(user_id: int, query: str) -> list[dict]:
    rows = await db.fetch(
        f"""
        SELECT {PUBLIC_FIELDS} {PUBLIC_FROM}
        WHERE u.username LIKE $2 AND u.id <> $1 AND u."blockedAt" IS NULL AND {NOT_BLOCKED}
        ORDER BY u.username
        LIMIT 20
        """,
        user_id,
        db.like_pattern(query.lower()),
    )
    return [to_public_user(r) for r in rows]


ONBOARDING_STEPS = ["city", "interests", "tutorial", "done"]


# Двигаем шаг только вперёд и только с текущего — если юзер потом
# меняет город в профиле, онбординг заново не включается
async def advance_onboarding(user_id: int, step: str):
    next_step = ONBOARDING_STEPS[ONBOARDING_STEPS.index(step) + 1]
    await db.execute(
        'UPDATE "User" SET "onboardingStep" = $3 WHERE id = $1 AND "onboardingStep" = $2',
        user_id,
        step,
        next_step,
    )
