import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

import socketio
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import config, db, sockets  # noqa: F401 — sockets регистрирует обработчики событий
from app.deps import Me, ip_of
from app.errors import HttpError
from app.limits import api_ip_limit, api_user_limit
from app.realtime import sio
from app.routes import admin, auth, conversations, games, groups, me, meta, reports, users
from app.security import SESSION_COOKIE, delete_expired_sessions, find_session
from app.services import games as game_service
from app.services.games import backfill_game_points

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("partiya")

CLIENT_DIST = Path(__file__).resolve().parents[2] / "client" / "dist"
MAX_BODY = 50 * 1024
MAX_AVATAR_BODY = me.MAX_AVATAR


async def cleanup_sessions():
    # просроченные сессии иначе удаляются только когда с ними кто-то придёт
    # на бесплатном Render сервер засыпает через 15 минут — поэтому чистим сразу при старте, потом раз в час
    while True:
        try:
            await delete_expired_sessions()
        except Exception:
            log.exception("session cleanup failed")
        await asyncio.sleep(60 * 60)


async def backfill():
    try:
        await backfill_game_points()
    except Exception:
        log.exception("game points backfill failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    await db.open_pool()
    tasks = [asyncio.create_task(cleanup_sessions()), asyncio.create_task(backfill())]
    yield
    # дожидаемся отмены всех фоновых задач, иначе они полезут в уже закрытый пул
    pending = [*tasks, *game_service._background]
    for task in pending:
        task.cancel()
    await asyncio.gather(*pending, return_exceptions=True)
    await db.close_pool()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

# Content-Security-Policy: свои скрипты, картинки карты с OpenStreetMap, шрифты Google
_ws_origins = " ".join(o.replace("http", "ws", 1) for o in config.CLIENT_ORIGINS)
CSP = "; ".join(
    [
        "default-src 'self'",
        "base-uri 'self'",
        "font-src 'self' https://fonts.gstatic.com",
        "form-action 'self'",
        "frame-ancestors 'self'",
        "img-src 'self' data: https://tile.openstreetmap.org",
        "object-src 'none'",
        "script-src 'self'",
        "script-src-attr 'none'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        f"connect-src 'self' {_ws_origins}",
        "upgrade-insecure-requests",
    ]
)
SECURITY_HEADERS = {
    "Content-Security-Policy": CSP,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Origin-Agent-Cluster": "?1",
    # OpenStreetMap не отдаёт тайлы без Referer; чужим сайтам уходит только адрес сайта без пути
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "X-DNS-Prefetch-Control": "off",
    "X-Frame-Options": "SAMEORIGIN",
}


def error(status: int, message: str) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


@app.middleware("http")
async def api_guard(request: Request, call_next):
    """Общее для всего /api: лимит по IP, проверка Origin, сессия, лимит по пользователю, размер тела."""
    path = request.url.path
    if not path.startswith("/api/") or path == "/api/health":
        return await call_next(request)

    if not api_ip_limit.hit(ip_of(request)):
        return error(429, api_ip_limit.message)

    # Защита от CSRF поверх SameSite=Lax: изменяющие запросы принимаем только с нашего фронта.
    # Без Origin приходят curl и тесты — их пускаем, чужой cookie у них всё равно нет
    origin = request.headers.get("origin")
    if request.method not in ("GET", "HEAD", "OPTIONS") and origin and not config.is_allowed_origin(origin):
        return error(403, "Запрос с недоверенного источника")

    limit = MAX_AVATAR_BODY if path == "/api/me/avatar" else MAX_BODY
    # без Content-Length размер заранее не проверить, а браузер его всегда ставит
    if "chunked" in request.headers.get("transfer-encoding", "").lower():
        return error(411, "Нужен заголовок Content-Length")
    length = request.headers.get("content-length")
    if length and length.isdigit() and int(length) > limit:
        return error(413, "Слишком большой файл или запрос")

    request.state.user = None
    session = await find_session(request.cookies.get(SESSION_COOKIE))
    if session:
        request.state.user = Me(session["userId"], session["username"], session["role"], session["id"])
        if not api_user_limit.hit(f"user:{session['userId']}"):
            return error(429, api_user_limit.message)

    return await call_next(request)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    for name, value in SECURITY_HEADERS.items():
        response.headers.setdefault(name, value)
    return response


@app.exception_handler(HttpError)
async def http_error(request: Request, err: HttpError):
    body = {"error": err.message}
    if err.fields:
        body["fields"] = err.fields
    return JSONResponse(body, status_code=err.status)


def plural(n: int, one: str, few: str, many: str) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return one
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return few
    return many


def field_message(err: dict) -> str:
    ctx = err.get("ctx") or {}
    kind = err["type"]
    if kind == "field":
        return err["msg"]
    if kind == "missing":
        return "Обязательное поле"
    if kind == "string_too_short":
        n = ctx["min_length"]
        return "Не может быть пустым" if n == 1 else f"Минимум {n} {plural(n, 'символ', 'символа', 'символов')}"
    if kind == "string_too_long":
        n = ctx["max_length"]
        return f"Максимум {n} {plural(n, 'символ', 'символа', 'символов')}"
    if kind in ("greater_than", "greater_than_equal", "less_than", "less_than_equal"):
        return "Число вне допустимого диапазона"
    if kind.startswith("datetime"):
        return "Укажи дату и время"
    return "Некорректное значение"


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, err: RequestValidationError):
    fields = {}
    for e in err.errors():
        if e["type"] == "json_invalid":
            return error(400, "Некорректный JSON")
        # loc выглядит как ("body", "title") — первый элемент нам не нужен
        key = ".".join(str(p) for p in e["loc"][1:]) or "_"
        fields.setdefault(key, field_message(e))
    return JSONResponse({"error": "Проверь введённые данные", "fields": fields}, status_code=400)


@app.exception_handler(StarletteHTTPException)
async def starlette_error(request: Request, err: StarletteHTTPException):
    messages = {404: "Не найдено", 405: "Метод не поддерживается"}
    return error(err.status_code, messages.get(err.status_code, str(err.detail)))


# Postgres не хранит символ \x00 в text — это мусорный ввод, а не ошибка сервера
@app.exception_handler(db.BadText)
async def bad_text(request: Request, err: Exception):
    return error(400, "Недопустимые символы в тексте")


@app.exception_handler(Exception)
async def server_error(request: Request, err: Exception):
    log.exception("unhandled error", exc_info=err)
    # этот обработчик Starlette зовёт снаружи всех middleware, поэтому заголовки ставим сами
    return JSONResponse({"error": "Ошибка сервера"}, status_code=500, headers=SECURITY_HEADERS)


# хостинг дёргает это, чтобы понять, что сервер поднялся
@app.get("/api/health")
async def health():
    return {"ok": True}


for module in (auth, me, users, conversations, games, groups, reports, admin, meta):
    app.include_router(module.router, prefix="/api")


# в проде фронт отдаёт этот же сервер; любые незнакомые пути — это страницы SPA
if config.IS_PROD and CLIENT_DIST.exists():

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str):
        if path.startswith("api/"):
            return error(404, "Не найдено")
        file = (CLIENT_DIST / path).resolve()
        if path and file.is_file() and file.is_relative_to(CLIENT_DIST):
            return FileResponse(file)
        return FileResponse(CLIENT_DIST / "index.html")


# Socket.IO живёт на /socket.io, всё остальное уходит в FastAPI
asgi = socketio.ASGIApp(sio, other_asgi_app=app)
