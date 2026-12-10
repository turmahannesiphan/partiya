from dataclasses import dataclass

from fastapi import Depends, Request

from app.errors import not_found, unauthorized
from app.levels import is_staff
from app.limits import RateLimit, client_ip


@dataclass
class Me:
    id: int
    username: str
    role: str
    session_id: int


def ip_of(request: Request) -> str:
    return client_ip(request.headers.get("x-forwarded-for"), request.client.host if request.client else None)


def current_user(request: Request) -> Me:
    # сессию заранее подгружает middleware в main.py
    me = getattr(request.state, "user", None)
    if me is None:
        raise unauthorized()
    return me


# Для модерации: чужим отвечаем 404, а не 403 — не светим, что такие адреса есть
def staff_only(me: Me = Depends(current_user)) -> Me:
    if not is_staff(me.role):
        raise not_found()
    return me


def admin_only(me: Me = Depends(current_user)) -> Me:
    if me.role != "admin":
        raise not_found()
    return me


def limit_by_ip(limit: RateLimit):
    def dep(request: Request):
        limit.check(ip_of(request))

    return Depends(dep)


def limit_by_user(limit: RateLimit):
    def dep(me: Me = Depends(current_user)):
        limit.check(f"user:{me.id}")

    return Depends(dep)
