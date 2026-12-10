from fastapi import APIRouter, Depends

from app import db
from app.deps import Me, current_user
from app.validation import optional_id

router = APIRouter()


@router.get("/cities")
async def cities(me: Me = Depends(current_user)):
    return {"cities": await db.fetch('SELECT * FROM "City" ORDER BY name')}


@router.get("/interests")
async def interests(me: Me = Depends(current_user)):
    return {"interests": await db.fetch('SELECT * FROM "Interest" ORDER BY id')}


@router.get("/locations")
async def locations(cityId: str | None = None, me: Me = Depends(current_user)):
    city_id = optional_id(cityId)
    if not city_id:
        city_id = await db.fetchval('SELECT "cityId" FROM "User" WHERE id = $1', me.id)
    if not city_id:
        return {"locations": []}
    rows = await db.fetch(
        'SELECT * FROM "Location" WHERE "cityId" = $1 ORDER BY recommended DESC, rating DESC NULLS LAST',
        city_id,
    )
    return {"locations": rows}
