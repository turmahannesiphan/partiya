from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import Field, field_validator

from app import db
from app.deps import Me, current_user, limit_by_user
from app.errors import bad_request
from app.limits import MINUTE, RateLimit, create_limit
from app.services import games
from app.services.geocode import geocode
from app.validation import Id, Model, PathId, fail, optional_id, trimmed

router = APIRouter(prefix="/games")

# поиск адреса ходит во внешний сервис — свой лимит на пользователя
geocode_limit = RateLimit(10, MINUTE, "Слишком часто ищешь адрес, подожди минуту")


class GameIn(Model):
    title: Annotated[str, trimmed(80, min_length=3)]
    gameName: Annotated[str, trimmed(80)] = ""
    description: Annotated[str, trimmed(1000)] = ""
    place: Annotated[str, trimmed(120)] = ""
    startsAt: datetime
    maxPlayers: int
    locationId: Id | None = None
    placeLat: Annotated[float, Field(ge=-90, le=90)] | None = None
    placeLng: Annotated[float, Field(ge=-180, le=180)] | None = None

    @field_validator("startsAt", mode="before")
    @classmethod
    def date_given(cls, value):
        if not value:
            fail("Укажи дату и время")
        return value

    @field_validator("startsAt")
    @classmethod
    def assume_utc(cls, value: datetime) -> datetime:
        # фронт шлёт toISOString() с Z; дату без пояса считаем UTC, а не роняем сравнение
        return value if value.tzinfo else value.replace(tzinfo=UTC)

    @field_validator("maxPlayers")
    @classmethod
    def players_range(cls, value: int) -> int:
        if value < 2:
            fail("Хотя бы 2 игрока")
        if value > 30:
            fail("Не больше 30")
        return value


@router.get("")
async def list_games(cityId: str | None = None, me: Me = Depends(current_user)):
    city_id = optional_id(cityId)
    if not city_id:
        city_id = await db.fetchval('SELECT "cityId" FROM "User" WHERE id = $1', me.id)
    return {"games": await games.list_games(me.id, city_id)}


@router.get("/geocode", dependencies=[limit_by_user(geocode_limit)])
async def find_address(q: str = "", me: Me = Depends(current_user)):
    q = q.strip()
    if not 3 <= len(q) <= 120:
        raise bad_request("Адрес — от 3 до 120 символов")
    city = await db.fetchrow(
        'SELECT c.lat, c.lng FROM "User" u JOIN "City" c ON c.id = u."cityId" WHERE u.id = $1',
        me.id,
    )
    if not city:
        return {"point": None}
    return {"point": await geocode(q, city)}


@router.post("", status_code=201, dependencies=[limit_by_user(create_limit)])
async def create_game(data: GameIn, me: Me = Depends(current_user)):
    return {"game": await games.create_game(me.id, data)}


@router.get("/{game_id}")
async def get_game(game_id: PathId, me: Me = Depends(current_user)):
    return {"game": await games.get_game(me.id, game_id)}


@router.post("/{game_id}/join")
async def join_game(game_id: PathId, me: Me = Depends(current_user)):
    return {"game": await games.join_game(me.id, me.username, game_id)}


@router.post("/{game_id}/leave")
async def leave_game(game_id: PathId, me: Me = Depends(current_user)):
    return {"game": await games.leave_game(me.id, me.username, game_id)}


@router.put("/{game_id}")
async def update_game(game_id: PathId, data: GameIn, me: Me = Depends(current_user)):
    return {"game": await games.update_game(me.id, game_id, data)}


@router.delete("/{game_id}", status_code=204)
async def cancel_game(game_id: PathId, me: Me = Depends(current_user)):
    await games.cancel_game(me.id, game_id)
