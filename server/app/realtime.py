"""Сервер Socket.IO и то, что нужно остальному коду: разослать событие в чат,
добавить пользователя в комнату, выкинуть сокеты. Сами обработчики событий — в sockets.py."""

import json
from datetime import datetime

import socketio

from app import config


class _Json:
    # python-socketio сериализует через этот модуль; стандартный json не умеет даты
    @staticmethod
    def dumps(obj, **kwargs):
        return json.dumps(obj, default=_default, **kwargs)

    @staticmethod
    def loads(s, **kwargs):
        return json.loads(s, **kwargs)


def _default(value):
    if isinstance(value, datetime):
        return value.isoformat()
    raise TypeError(f"не умею сериализовать {type(value).__name__}")


# Origin проверяет сама библиотека: браузер к WebSocket CORS не применяет,
# а без этой проверки любой сайт мог бы подключиться с нашей cookie.
# Запрос без Origin пропускается — так ходит только same-origin polling и тесты
sio = socketio.AsyncServer(
    async_mode="asgi",
    cors_allowed_origins=config.CLIENT_ORIGINS,
    cors_credentials=True,
    max_http_buffer_size=64 * 1024,
    ping_interval=20,
    ping_timeout=20,
    json=_Json,
)


def conv_room(conversation_id: int) -> str:
    return f"conv:{conversation_id}"


def user_room(user_id: int) -> str:
    return f"user:{user_id}"


def session_room(session_id: int) -> str:
    return f"session:{session_id}"


def sids_in(room: str) -> list[str]:
    return [sid for sid, _ in sio.manager.get_participants("/", room)]


async def join_conversation(user_ids: list[int], conversation_id: int):
    for user_id in user_ids:
        for sid in sids_in(user_room(user_id)):
            await sio.enter_room(sid, conv_room(conversation_id))


async def leave_conversation(user_id: int, conversation_id: int):
    for sid in sids_in(user_room(user_id)):
        await sio.leave_room(sid, conv_room(conversation_id))


async def emit_to_conversation(conversation_id: int, event: str, payload):
    await sio.emit(event, payload, to=conv_room(conversation_id))


# Игру или группу удалили: участники убирают чат из списка, сокеты выходят из комнаты
async def close_conversation(conversation_id: int):
    room = conv_room(conversation_id)
    await sio.emit("conversation:removed", {"conversationId": conversation_id}, to=room)
    await sio.close_room(room)


async def disconnect_user(user_id: int):
    for sid in sids_in(user_room(user_id)):
        await sio.disconnect(sid)


async def disconnect_session(session_id: int):
    for sid in sids_in(session_room(session_id)):
        await sio.disconnect(sid)
