from typing import Annotated

from fastapi import APIRouter, Depends, Request

from app import db
from app.deps import Me, current_user
from app.errors import HttpError, bad_request
from app.services.users import advance_onboarding, get_me
from app.services.xp import award_xp
from app.validation import Id, Model, trimmed

router = APIRouter(prefix="/me")

MAX_AVATAR = 200 * 1024


class CityIn(Model):
    cityId: Id


class InterestsIn(Model):
    interestIds: list[Id]


class BioIn(Model):
    bio: Annotated[str, trimmed(300)]


@router.patch("/city")
async def set_city(data: CityIn, me: Me = Depends(current_user)):
    if not await db.fetchval('SELECT 1 FROM "City" WHERE id = $1', data.cityId):
        raise bad_request("Такого города нет", {"cityId": "Выбери город из списка"})

    await db.execute('UPDATE "User" SET "cityId" = $2 WHERE id = $1', me.id, data.cityId)
    await advance_onboarding(me.id, "city")
    return {"user": await get_me(me.id)}


@router.put("/interests")
async def set_interests(data: InterestsIn, me: Me = Depends(current_user)):
    if not data.interestIds:
        raise bad_request("Проверь введённые данные", {"interestIds": "Выбери хотя бы один интерес"})
    if len(data.interestIds) > 12:
        raise bad_request("Проверь введённые данные", {"interestIds": "Не больше 12"})

    ids = list(set(data.interestIds))
    found = await db.fetchval('SELECT count(*) FROM "Interest" WHERE id = ANY($1::int[])', ids)
    if found != len(ids):
        raise bad_request("Неизвестный интерес")

    # старые интересы стираем и пишем новые одной транзакцией
    async with db.transaction() as conn:
        await conn.execute('DELETE FROM "UserInterest" WHERE "userId" = $1', me.id)
        await conn.executemany(
            'INSERT INTO "UserInterest" ("userId", "interestId") VALUES ($1, $2)',
            [(me.id, interest_id) for interest_id in ids],
        )
    await advance_onboarding(me.id, "interests")
    return {"user": await get_me(me.id)}


@router.post("/onboarding/complete")
async def complete_onboarding(me: Me = Depends(current_user)):
    step = await db.fetchval('SELECT "onboardingStep" FROM "User" WHERE id = $1', me.id)
    if step in ("city", "interests"):
        raise bad_request("Сначала выбери город и интересы")

    await advance_onboarding(me.id, "tutorial")
    await award_xp(me.id, "onboarding")
    return {"user": await get_me(me.id)}


@router.patch("")
async def update_bio(data: BioIn, me: Me = Depends(current_user)):
    await db.execute('UPDATE "User" SET bio = $2 WHERE id = $1', me.id, data.bio)
    return {"user": await get_me(me.id)}


# JPEG до 200 КБ: клиент сам ужимает фото до 256px, поэтому храним прямо в базе (BYTEA)
@router.put("/avatar")
async def upload_avatar(request: Request, me: Me = Depends(current_user)):
    if request.headers.get("content-type", "").split(";")[0].strip() != "image/jpeg":
        raise bad_request("Нужна картинка в формате JPEG")
    data = await request.body()
    if len(data) > MAX_AVATAR:
        raise HttpError(413, "Слишком большой файл или запрос")
    # у любого JPEG первые три байта FF D8 FF
    if len(data) < 4 or data[:3] != b"\xff\xd8\xff":
        raise bad_request("Нужна картинка в формате JPEG")

    await db.execute(
        'UPDATE "User" SET avatar = $2, "avatarVersion" = "avatarVersion" + 1 WHERE id = $1',
        me.id,
        data,
    )
    return {"user": await get_me(me.id)}


@router.delete("/avatar")
async def delete_avatar(me: Me = Depends(current_user)):
    await db.execute('UPDATE "User" SET avatar = NULL, "avatarVersion" = "avatarVersion" + 1 WHERE id = $1', me.id)
    return {"user": await get_me(me.id)}
