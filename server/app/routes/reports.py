from typing import Annotated

from fastapi import APIRouter, Depends

from app.deps import Me, current_user, limit_by_user
from app.limits import report_limit
from app.services.reports import create_report
from app.validation import Id, Model, trimmed

router = APIRouter(prefix="/reports")


class ReportIn(Model):
    messageId: Id | None = None
    userId: Id | None = None
    reason: Annotated[str, trimmed(500, min_length=3)]


@router.post("", status_code=201, dependencies=[limit_by_user(report_limit)])
async def report(data: ReportIn, me: Me = Depends(current_user)):
    await create_report(me.id, data.messageId, data.userId, data.reason)
    return {}
