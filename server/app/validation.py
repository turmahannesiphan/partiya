import re
from typing import Annotated

from fastapi import Path
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints
from pydantic_core import PydanticCustomError

from app.errors import bad_request


# Ошибки с типом "field" показываем пользователю как есть — текст в них уже по-русски
def fail(msg: str):
    raise PydanticCustomError("field", msg)


class Model(BaseModel):
    model_config = ConfigDict(extra="ignore")


def trimmed(max_length: int, min_length: int = 0):
    # пробелы по краям срезаем; текст ошибок по-русски делает обработчик в main.py
    return StringConstraints(strip_whitespace=True, min_length=min_length, max_length=max_length)


# id в базе — int4; больше — сразу 400, а не DataError от asyncpg и 500
MAX_ID = 2_147_483_647
Id = Annotated[int, Field(gt=0, le=MAX_ID)]
PathId = Annotated[int, Path(gt=0, le=MAX_ID)]

RESERVED_USERNAMES = {"admin", "support", "system", "partiya", "moderator", "root"}
USERNAME_RE = re.compile(r"^[a-z0-9_]{3,20}$")
# без пробелов, без двух точек подряд, в домене обязательно есть точка
EMAIL_RE = re.compile(r"^(?!\.)(?!.*\.\.)[A-Za-z0-9_'+\-.]*[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$")


def check_username(value: str, allow_reserved: bool = False) -> str:
    value = value.strip().lower()
    if not USERNAME_RE.match(value):
        fail("От 3 до 20 символов: латиница, цифры и _")
    if not allow_reserved and value in RESERVED_USERNAMES:
        fail("Этот ник занят")
    return value


def check_password(value: str) -> str:
    if len(value) < 8:
        fail("Минимум 8 символов")
    # bcrypt не берёт больше 72 байт
    if len(value.encode()) > 72:
        fail("Слишком длинный пароль")
    if not any(ch.isalpha() for ch in value) or not re.search(r"[0-9]", value):
        fail("Нужны буквы и хотя бы одна цифра")
    return value


def check_email(value: str) -> str:
    value = value.strip().lower()
    if len(value) > 254 or not EMAIL_RE.match(value):
        fail("Некорректный email")
    return value


Username = Annotated[str, AfterValidator(check_username)]
Password = Annotated[str, AfterValidator(check_password)]
Email = Annotated[str, AfterValidator(check_email)]


def optional_id(value: str | None) -> int | None:
    # ?cityId= пустой — то же, что без параметра
    if not value:
        return None
    if not value.isdigit() or not 0 < int(value) <= MAX_ID:
        raise bad_request("Проверь введённые данные")
    return int(value)
