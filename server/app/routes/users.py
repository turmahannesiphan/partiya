import base64

from fastapi import APIRouter, Depends, Response

from app import db
from app.deps import Me, current_user
from app.errors import not_found
from app.services.blocks import block_user, unblock_user
from app.services.users import get_profile, search_users, suggest_players
from app.validation import PathId

router = APIRouter(prefix="/users")

# прозрачный пиксель вместо 404: у кого фото нет, под картинкой видна буква-аватар
EMPTY_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
)


@router.get("/suggested")
async def suggested(me: Me = Depends(current_user)):
    return {"users": await suggest_players(me.id)}


@router.get("/search")
async def search(q: str = "", me: Me = Depends(current_user)):
    q = q.strip()
    if not 2 <= len(q) <= 20:
        return {"users": []}
    return {"users": await search_users(me.id, q)}


@router.get("/{user_id}/avatar")
async def avatar(user_id: PathId, me: Me = Depends(current_user)):
    # как и профиль: заблокированных админом и тех, кто заблокировал меня, не показываем
    data = await db.fetchval(
        """
        SELECT avatar FROM "User" u
        WHERE u.id = $2 AND u."blockedAt" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "UserBlock" WHERE "blockerId" = u.id AND "blockedId" = $1)
        """,
        me.id,
        user_id,
    )
    headers = {"Cache-Control": "private, max-age=300"}
    if data:
        return Response(data, media_type="image/jpeg", headers=headers)
    return Response(EMPTY_PNG, media_type="image/png", headers=headers)


@router.get("/{username}")
async def profile(username: str, me: Me = Depends(current_user)):
    username = username.lower()
    if len(username) > 20:
        raise not_found("Пользователь не найден")
    return {"user": await get_profile(me.id, username)}


@router.post("/{user_id}/block", status_code=204)
async def block(user_id: PathId, me: Me = Depends(current_user)):
    await block_user(me.id, user_id)


@router.delete("/{user_id}/block", status_code=204)
async def unblock(user_id: PathId, me: Me = Depends(current_user)):
    await unblock_user(me.id, user_id)
