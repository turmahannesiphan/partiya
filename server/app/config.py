import os

from dotenv import load_dotenv

load_dotenv()

ENV = os.getenv("APP_ENV", "development")
IS_PROD = ENV == "production"
IS_TEST = ENV == "test"

DATABASE_URL = os.environ["DATABASE_URL"]
PORT = int(os.getenv("PORT", "4000"))

# через запятую, если фронтов несколько; на Render адрес сайта приходит сам в RENDER_EXTERNAL_URL.
# Свой домен в CLIENT_ORIGIN не отключает адрес *.onrender.com — пускаем оба
_origins = (
    ",".join(filter(None, [os.getenv("CLIENT_ORIGIN"), os.getenv("RENDER_EXTERNAL_URL")])) or "http://localhost:5173"
)
CLIENT_ORIGINS = [o.strip() for o in _origins.split(",") if o.strip()]

# Сколько прокси стоит перед сервером. Без прокси — 0: иначе клиент сам пишет
# X-Forwarded-For и обходит лимиты
TRUST_PROXY = int(os.getenv("TRUST_PROXY", "0"))

SESSION_TTL_DAYS = 30
BCRYPT_ROUNDS = int(os.getenv("BCRYPT_ROUNDS", "12"))


def is_allowed_origin(origin: str | None) -> bool:
    return bool(origin) and origin in CLIENT_ORIGINS
