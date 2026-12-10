"""Обработчики событий Socket.IO: подключение, сообщения, реакции, прочтение, «печатает», онлайн."""

import logging
import uuid
from dataclasses import dataclass, field
from http.cookies import SimpleCookie
from typing import Annotated

from pydantic import BaseModel, Field, TypeAdapter, ValidationError, field_validator

from app import config, db
from app.errors import HttpError
from app.limits import RateLimit, SlidingWindow, client_ip
from app.realtime import conv_room, session_room, sids_in, sio, user_room
from app.security import SESSION_COOKIE, find_session
from app.services import chat
from app.validation import Id

log = logging.getLogger(__name__)

MAX_SOCKETS_PER_USER = 1000 if config.IS_TEST else 20
# новые подключения с одного IP; переподключение после обрыва — это одно-два в минуту
connect_limit = RateLimit(10_000 if config.IS_TEST else 60, 60, "too many connections")

presence_ids = TypeAdapter(Annotated[list[Id], Field(max_length=500)])


@dataclass
class Conn:
    user_id: int
    username: str
    session_id: int
    counted: bool = False
    # 20 сообщений за 10 секунд — с запасом для живого человека, но флуд режет
    messages: SlidingWindow = field(default_factory=lambda: SlidingWindow(20, 10))
    typing: SlidingWindow = field(default_factory=lambda: SlidingWindow(10, 5))


conns: dict[str, Conn] = {}
# сколько вкладок/устройств у пользователя онлайн
online: dict[int, int] = {}


class SendIn(BaseModel):
    conversationId: Id
    # точную длину проверяет chat.send_message уже после strip и с понятной ошибкой, здесь отсекаем мусор
    body: Annotated[str, Field(min_length=1, max_length=chat.MAX_MESSAGE_LENGTH * 2)]
    clientId: str
    replyToId: Id | None = None

    @field_validator("clientId")
    @classmethod
    def uuid_like(cls, value: str) -> str:
        uuid.UUID(value)
        return value


class ReactIn(BaseModel):
    messageId: Id
    emoji: Annotated[str, Field(max_length=16)]


class ReadIn(BaseModel):
    conversationId: Id
    messageId: Id


class TypingIn(BaseModel):
    conversationId: Id


def acked(handler):
    """Оборачивает обработчик: ответ клиенту всегда {ok: true, ...} или {ok: false, error}."""

    async def wrapper(sid, data=None):
        try:
            result = await handler(sid, data)
            return {"ok": True, **result}
        except HttpError as err:
            return {"ok": False, "error": err.message}
        except (ValidationError, db.BadText):
            return {"ok": False, "error": "Некорректные данные"}
        except Exception:
            log.exception("socket handler error")
            return {"ok": False, "error": "Что-то пошло не так"}

    return wrapper


@sio.event
async def connect(sid, environ, auth=None):
    scope = environ.get("asgi.scope", {})
    remote = scope["client"][0] if scope.get("client") else None
    if not connect_limit.hit(client_ip(environ.get("HTTP_X_FORWARDED_FOR"), remote)):
        raise ConnectionRefusedError("too many connections")

    cookies = SimpleCookie(environ.get("HTTP_COOKIE", ""))
    token = cookies[SESSION_COOKIE].value if SESSION_COOKIE in cookies else None
    # любое другое исключение библиотека не превращает в отказ: сокет повис бы полуподключённым
    try:
        session = await find_session(token)
    except Exception:
        log.exception("socket session lookup failed")
        raise ConnectionRefusedError("unavailable") from None
    if not session:
        raise ConnectionRefusedError("unauthorized")
    if len(sids_in(user_room(session["userId"]))) >= MAX_SOCKETS_PER_USER:
        raise ConnectionRefusedError("too many connections")

    conns[sid] = Conn(user_id=session["userId"], username=session["username"], session_id=session["id"])
    # в эти комнаты входим сразу: если человек выйдет или его заблокируют, пока грузятся чаты,
    # disconnect_session / disconnect_user уже найдут этот сокет
    await sio.enter_room(sid, user_room(session["userId"]))
    await sio.enter_room(sid, session_room(session["id"]))
    # чаты грузим уже после подключения: из обработчика connect нельзя слать события
    sio.start_background_task(after_connect, sid)


async def after_connect(sid: str):
    conn = conns.get(sid)
    if not conn:
        return
    try:
        rows = await db.fetch('SELECT "conversationId" FROM "ConversationMember" WHERE "userId" = $1', conn.user_id)
    except Exception:
        log.exception("socket connect failed")
        await sio.disconnect(sid)
        return
    # сокет мог отвалиться, пока ходили в базу
    if sid not in conns:
        return

    rooms = [conv_room(r["conversationId"]) for r in rows]
    for room in rooms:
        await sio.enter_room(sid, room)

    conn.counted = True
    online[conn.user_id] = online.get(conn.user_id, 0) + 1
    if online[conn.user_id] == 1 and rooms:
        await sio.emit("presence", {"userId": conn.user_id, "online": True}, to=rooms, skip_sid=sid)

    await sio.emit("ready", to=sid)


@sio.event
async def disconnect(sid, reason=None):
    conn = conns.pop(sid, None)
    if not conn or not conn.counted:
        return
    left = online.get(conn.user_id, 1) - 1
    if left > 0:
        online[conn.user_id] = left
        return

    online.pop(conn.user_id, None)
    last_seen = db.now()
    # комнаты сокета здесь ещё на месте — библиотека убирает их после этого обработчика
    rooms = [r for r in sio.rooms(sid) if r.startswith("conv:")]
    # если обработчик упадёт, библиотека не уберёт сокет из комнат,
    # а при выходе с сервера ошибка улетит в HTTP-запрос /logout — поэтому глушим и пишем в лог
    try:
        if rooms:
            payload = {"userId": conn.user_id, "online": False, "lastSeenAt": last_seen}
            await sio.emit("presence", payload, to=rooms, skip_sid=sid)
        await db.execute('UPDATE "User" SET "lastSeenAt" = $2 WHERE id = $1', conn.user_id, last_seen)
    except Exception:
        log.exception("socket disconnect cleanup failed")


def is_online(user_id: int) -> bool:
    return online.get(user_id, 0) > 0


@sio.on("message:send")
@acked
async def send_message(sid, data):
    conn = conns[sid]
    if not conn.messages.allow():
        raise HttpError(429, "Слишком часто, подожди пару секунд")

    msg = SendIn.model_validate(data)
    message, duplicate = await chat.send_message(
        conn.user_id, msg.conversationId, msg.body, msg.clientId, msg.replyToId
    )
    # при дубле не рассылаем повторно — остальные уже получили его в первый раз
    if not duplicate:
        # на случай, если комнату ещё не подцепили (чат создан с другого устройства)
        await sio.enter_room(sid, conv_room(msg.conversationId))
        await sio.emit("message:new", message, to=conv_room(msg.conversationId))
    return {"message": message}


@sio.on("message:react")
@acked
async def react(sid, data):
    conn = conns[sid]
    if not conn.messages.allow():
        raise HttpError(429, "Слишком часто, подожди пару секунд")
    msg = ReactIn.model_validate(data)
    return {"reactions": await chat.toggle_reaction(conn.user_id, msg.messageId, msg.emoji)}


@sio.on("conversation:read")
@acked
async def read(sid, data):
    conn = conns[sid]
    msg = ReadIn.model_validate(data)
    if await chat.mark_read(conn.user_id, msg.conversationId, msg.messageId):
        await sio.emit(
            "conversation:read",
            {"conversationId": msg.conversationId, "messageId": msg.messageId, "userId": conn.user_id},
            to=conv_room(msg.conversationId),
        )
    return {}


@sio.on("typing")
async def typing(sid, data=None):
    conn = conns.get(sid)
    try:
        msg = TypingIn.model_validate(data)
    except ValidationError:
        return
    if not conn or not conn.typing.allow():
        return
    room = conv_room(msg.conversationId)
    # быстрая проверка без базы: в комнате сокет только если он участник
    if room not in sio.rooms(sid):
        return
    await sio.emit(
        "typing",
        {"conversationId": msg.conversationId, "userId": conn.user_id, "username": conn.username},
        to=room,
        skip_sid=sid,
    )


# Отвечаем только про тех, с кем есть общий чат, — их статус и так приходит
# через события presence. Иначе можно было бы следить за онлайном любого пользователя
@sio.on("presence:get")
@acked
async def presence(sid, data):
    conn = conns[sid]
    data = presence_ids.validate_python(data)
    candidates = [i for i in set(data) if is_online(i)]
    if not candidates:
        return {"online": []}
    rows = await db.fetch(
        """
        SELECT DISTINCT them."userId"
        FROM "ConversationMember" them
        JOIN "ConversationMember" mine ON mine."conversationId" = them."conversationId" AND mine."userId" = $1
        WHERE them."userId" = ANY($2::int[])
        """,
        conn.user_id,
        candidates,
    )
    return {"online": [r["userId"] for r in rows]}
