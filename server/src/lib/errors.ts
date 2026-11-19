export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message)
  }
}

export const badRequest = (msg: string, fields?: Record<string, string>) => new HttpError(400, msg, fields)
export const unauthorized = (msg = 'Нужно войти в аккаунт') => new HttpError(401, msg)
export const forbidden = (msg = 'Нет доступа') => new HttpError(403, msg)
export const notFound = (msg = 'Не найдено') => new HttpError(404, msg)
export const conflict = (msg: string, fields?: Record<string, string>) => new HttpError(409, msg, fields)
