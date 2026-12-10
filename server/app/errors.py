class HttpError(Exception):
    def __init__(self, status: int, message: str, fields: dict[str, str] | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.fields = fields


def bad_request(msg: str, fields: dict[str, str] | None = None) -> HttpError:
    return HttpError(400, msg, fields)


def unauthorized(msg: str = "Нужно войти в аккаунт") -> HttpError:
    return HttpError(401, msg)


def forbidden(msg: str = "Нет доступа") -> HttpError:
    return HttpError(403, msg)


def not_found(msg: str = "Не найдено") -> HttpError:
    return HttpError(404, msg)


def conflict(msg: str, fields: dict[str, str] | None = None) -> HttpError:
    return HttpError(409, msg, fields)
