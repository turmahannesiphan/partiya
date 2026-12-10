from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.deps import Me, current_user, limit_by_user
from app.limits import direct_limit
from app.services import chat
from app.validation import MAX_ID, Id, Model, PathId

router = APIRouter(prefix="/conversations")


class DirectIn(Model):
    userId: Id


@router.get("")
async def list_conversations(me: Me = Depends(current_user)):
    return {"conversations": await chat.list_conversations(me.id)}


@router.post("/direct", dependencies=[limit_by_user(direct_limit)])
async def open_direct(data: DirectIn, me: Me = Depends(current_user)):
    return {"conversationId": await chat.open_direct(me.id, data.userId)}


@router.get("/{conversation_id}")
async def get_conversation(conversation_id: PathId, me: Me = Depends(current_user)):
    return {"conversation": await chat.get_conversation(me.id, me.role, conversation_id)}


@router.get("/{conversation_id}/messages")
async def get_messages(
    conversation_id: PathId,
    before: Annotated[int | None, Query(gt=0, le=MAX_ID)] = None,
    after: Annotated[int | None, Query(ge=0, le=MAX_ID)] = None,
    limit: Annotated[int | None, Query(ge=1, le=100)] = None,
    me: Me = Depends(current_user),
):
    return await chat.get_messages(me.id, me.role, conversation_id, before, after, limit)
