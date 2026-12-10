from fastapi import APIRouter, Depends, Request, Response
from pydantic import ValidationInfo, field_validator

from app import db, realtime
from app.deps import Me, current_user, ip_of, limit_by_ip, limit_by_user
from app.errors import bad_request, conflict, forbidden, unauthorized
from app.limits import MIN15, RateLimit
from app.security import (
    clear_session_cookie,
    create_session,
    delete_other_sessions,
    delete_session,
    hash_password,
    set_session_cookie,
    verify_password,
)
from app.services.users import get_me
from app.validation import Email, Model, Password, Username, check_username, fail

router = APIRouter(prefix="/auth")

auth_limit = RateLimit(20, MIN15, "Слишком много попыток, попробуй позже")
# считаем только неудачные входы — лимит нужен против перебора пароля
login_limit = RateLimit(10, MIN15, "Слишком много неудачных попыток, подожди 15 минут")
# Ключ — логин вместе с IP. Только по логину было нельзя: любой мог ввести 20 раз
# неверный пароль к чужому нику, и хозяин 15 минут не мог бы зайти
account_login_limit = RateLimit(5, MIN15, "Слишком много неудачных попыток входа в этот аккаунт, подожди 15 минут")
password_change_limit = RateLimit(5, MIN15, "Слишком много попыток, подожди 15 минут")
# ник проверяется на каждый ввод, поэтому лимит мягкий
username_limit = RateLimit(300, MIN15, "Слишком много проверок, попробуй позже")


class RegisterIn(Model):
    email: Email
    username: Username
    password: Password
    passwordConfirm: str

    @field_validator("passwordConfirm")
    @classmethod
    def same_password(cls, value: str, info: ValidationInfo) -> str:
        if "password" in info.data and value != info.data["password"]:
            fail("Пароли не совпадают")
        return value


class LoginIn(Model):
    login: str
    password: str

    @field_validator("login")
    @classmethod
    def clean_login(cls, value: str) -> str:
        value = value.strip().lower()
        if not value or len(value) > 254:
            fail("Введи ник или email")
        return value

    @field_validator("password")
    @classmethod
    def not_empty(cls, value: str) -> str:
        if not value or len(value) > 200:
            fail("Введи пароль")
        return value


class ChangePasswordIn(Model):
    currentPassword: str
    password: Password
    passwordConfirm: str

    @field_validator("currentPassword")
    @classmethod
    def current_given(cls, value: str) -> str:
        if not value or len(value) > 200:
            fail("Введи текущий пароль")
        return value

    @field_validator("password")
    @classmethod
    def not_same(cls, value: str, info: ValidationInfo) -> str:
        if value == info.data.get("currentPassword"):
            fail("Новый пароль совпадает со старым")
        return value

    @field_validator("passwordConfirm")
    @classmethod
    def same_password(cls, value: str, info: ValidationInfo) -> str:
        if "password" in info.data and value != info.data["password"]:
            fail("Пароли не совпадают")
        return value


@router.post("/register", status_code=201, dependencies=[limit_by_ip(auth_limit)])
async def register(data: RegisterIn, response: Response):
    taken = await db.fetchrow(
        'SELECT email, username FROM "User" WHERE email = $1 OR username = $2 LIMIT 1',
        data.email,
        data.username,
    )
    if taken:
        fields = {}
        if taken["email"] == data.email:
            fields["email"] = "Этот email уже зарегистрирован"
        if taken["username"] == data.username:
            fields["username"] = "Этот ник уже занят"
        raise conflict("Аккаунт уже существует", fields)

    password_hash = await hash_password(data.password)
    try:
        user_id = await db.fetchval(
            'INSERT INTO "User" (email, username, "passwordHash") VALUES ($1, $2, $3) RETURNING id',
            data.email,
            data.username,
            password_hash,
        )
    except db.UniqueViolation:
        # кто-то занял ник между проверкой и вставкой
        raise conflict("Email или ник уже заняты") from None

    set_session_cookie(response, await create_session(user_id))
    return {"user": await get_me(user_id)}


@router.post("/login")
async def login(data: LoginIn, request: Request, response: Response):
    ip = ip_of(request)
    account_key = f"login:{ip}:{data.login}"
    login_limit.check(ip)
    account_login_limit.check(account_key)

    column = "email" if "@" in data.login else "username"
    user = await db.fetchrow(f'SELECT id, "passwordHash", "blockedAt" FROM "User" WHERE {column} = $1', data.login)

    ok = await verify_password(data.password, user["passwordHash"] if user else None)
    # одна и та же ошибка, чтобы нельзя было проверить, есть ли такой логин
    if not user or not ok:
        raise unauthorized("Неверный логин или пароль")
    # о блокировке говорим только тому, кто знает пароль
    if user["blockedAt"]:
        raise forbidden("Аккаунт заблокирован администратором")

    login_limit.undo(ip)
    account_login_limit.undo(account_key)
    # повторный вход с того же браузера не должен копить «устройства» в базе
    old = getattr(request.state, "user", None)
    if old:
        await delete_session(old.session_id)
        await realtime.disconnect_session(old.session_id)
    set_session_cookie(response, await create_session(user["id"]))
    return {"user": await get_me(user["id"])}


@router.post("/logout", status_code=204)
async def logout(request: Request, response: Response):
    me = getattr(request.state, "user", None)
    if me:
        await delete_session(me.session_id)
        await realtime.disconnect_session(me.session_id)
    clear_session_cookie(response)


async def logout_other_devices(me: Me) -> int:
    ids = await delete_other_sessions(me.id, me.session_id)
    for session_id in ids:
        await realtime.disconnect_session(session_id)
    return len(ids)


# старый пароль мог утечь, так что остальные устройства выкидываем
@router.post("/password", status_code=204, dependencies=[limit_by_user(password_change_limit)])
async def change_password(data: ChangePasswordIn, me: Me = Depends(current_user)):
    current_hash = await db.fetchval('SELECT "passwordHash" FROM "User" WHERE id = $1', me.id)
    # 400, а не 401 — это ошибка в поле формы, а не конец сессии
    if not await verify_password(data.currentPassword, current_hash):
        raise bad_request("Неверный текущий пароль", {"currentPassword": "Неверный пароль"})

    # раз пароль верный — эта попытка не в счёт
    password_change_limit.undo(f"user:{me.id}")
    new_hash = await hash_password(data.password)
    await db.execute('UPDATE "User" SET "passwordHash" = $2 WHERE id = $1', me.id, new_hash)
    await logout_other_devices(me)


@router.post("/logout-others")
async def logout_others(me: Me = Depends(current_user)):
    return {"count": await logout_other_devices(me)}


@router.get("/me")
async def me_info(me: Me = Depends(current_user)):
    return {"user": await get_me(me.id)}


@router.get("/username-available", dependencies=[limit_by_ip(username_limit)])
async def username_available(username: str = ""):
    try:
        username = check_username(username)
    except ValueError as err:
        # PydanticCustomError — наследник ValueError, текст в нём уже для человека
        return {"available": False, "reason": str(err)}
    taken = await db.fetchval('SELECT 1 FROM "User" WHERE username = $1', username)
    return {"available": not taken, "reason": "Этот ник уже занят" if taken else None}
