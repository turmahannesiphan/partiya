from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import Field

from app.deps import Me, admin_only, staff_only
from app.services import admin
from app.services.chat import delete_message
from app.services.reports import list_reports, resolve_report
from app.validation import Id, Model, PathId, optional_id, trimmed

# Весь раздел — для модераторов и админа, отдельные действия — только админу
router = APIRouter(prefix="/admin", dependencies=[Depends(staff_only)])


class RoleIn(Model):
    role: Literal["user", "moderator"]


class LocationIn(Model):
    name: Annotated[str, trimmed(80, min_length=2)]
    address: Annotated[str, trimmed(120, min_length=3)]
    kind: Literal["club", "anticafe", "bar", "library"]
    description: Annotated[str, trimmed(500)] = ""
    lat: Annotated[float, Field(ge=-90, le=90)]
    lng: Annotated[float, Field(ge=-180, le=180)]
    recommended: bool = False
    cityId: Id


@router.get("/users")
async def list_users(q: str = "", me: Me = Depends(admin_only)):
    return {"users": await admin.list_users(q.strip()[:254] or None)}


@router.post("/users/{user_id}/block")
async def block_user(user_id: PathId, me: Me = Depends(admin_only)):
    return {"user": await admin.set_blocked(me.id, user_id, True)}


@router.post("/users/{user_id}/unblock")
async def unblock_user(user_id: PathId, me: Me = Depends(admin_only)):
    return {"user": await admin.set_blocked(me.id, user_id, False)}


@router.patch("/users/{user_id}/role")
async def set_role(user_id: PathId, data: RoleIn, me: Me = Depends(admin_only)):
    return {"user": await admin.set_role(me.id, user_id, data.role)}


@router.get("/games")
async def list_games():
    return {"games": await admin.list_all_games()}


@router.delete("/games/{game_id}", status_code=204)
async def delete_game(game_id: PathId):
    await admin.delete_game(game_id)


@router.get("/groups")
async def list_groups():
    return {"groups": await admin.list_all_groups()}


@router.delete("/groups/{group_id}", status_code=204)
async def delete_group(group_id: PathId):
    await admin.delete_group(group_id)


@router.delete("/messages/{message_id}", status_code=204)
async def delete_chat_message(message_id: PathId):
    await delete_message(message_id)


@router.get("/locations")
async def list_locations(cityId: str | None = None):
    return {"locations": await admin.list_locations(optional_id(cityId))}


@router.post("/locations", status_code=201)
async def create_location(data: LocationIn):
    return {"location": await admin.create_location(data)}


@router.put("/locations/{location_id}")
async def update_location(location_id: PathId, data: LocationIn):
    return {"location": await admin.update_location(location_id, data)}


@router.delete("/locations/{location_id}", status_code=204)
async def delete_location(location_id: PathId):
    await admin.delete_location(location_id)


@router.get("/reports")
async def get_reports(status: Literal["open", "resolved"] = "open"):
    return {"reports": await list_reports(status)}


@router.post("/reports/{report_id}/resolve", status_code=204)
async def resolve(report_id: PathId):
    await resolve_report(report_id)
