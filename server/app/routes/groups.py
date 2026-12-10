from typing import Annotated

from fastapi import APIRouter, Depends

from app.deps import Me, current_user, limit_by_user
from app.limits import create_limit
from app.services import groups
from app.validation import Model, PathId, optional_id, trimmed

router = APIRouter(prefix="/groups")


class GroupIn(Model):
    name: Annotated[str, trimmed(60, min_length=3)]
    description: Annotated[str, trimmed(500)] = ""


@router.get("")
async def list_groups(cityId: str | None = None, q: str = "", me: Me = Depends(current_user)):
    # без cityId показываем группы со всех городов — их немного, и онлайн-группы тоже нужны
    q = q.strip()[:50]
    return {"groups": await groups.list_groups(me.id, optional_id(cityId), q or None)}


@router.post("", status_code=201, dependencies=[limit_by_user(create_limit)])
async def create_group(data: GroupIn, me: Me = Depends(current_user)):
    return {"group": await groups.create_group(me.id, data.name, data.description)}


@router.get("/{group_id}")
async def get_group(group_id: PathId, me: Me = Depends(current_user)):
    return {"group": await groups.get_group(me.id, group_id)}


@router.post("/{group_id}/join")
async def join_group(group_id: PathId, me: Me = Depends(current_user)):
    return {"group": await groups.join_group(me.id, me.username, group_id)}


@router.post("/{group_id}/leave")
async def leave_group(group_id: PathId, me: Me = Depends(current_user)):
    return {"group": await groups.leave_group(me.id, me.username, group_id)}


@router.delete("/{group_id}", status_code=204)
async def delete_group(group_id: PathId, me: Me = Depends(current_user)):
    await groups.delete_own_group(me.id, group_id)
