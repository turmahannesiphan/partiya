export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message)
  }
}

type Options = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
}

// сессия кончилась посреди работы (истекла, выкинули с другого устройства) — AuthProvider разлогинит
let onUnauthorized = () => {}
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn
}

export async function http<T>(path: string, { method = 'GET', body }: Options = {}): Promise<T> {
  let res: Response
  // картинку (фото профиля) шлём как есть, остальное — JSON
  const isFile = body instanceof Blob
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': isFile ? body.type : 'application/json' },
      body: body === undefined ? undefined : isFile ? body : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'Нет связи с сервером')
  }

  if (res.status === 204) return undefined as T

  const data = await res.json().catch(() => ({}))
  // на /auth/login 401 — это просто неверный пароль
  if (res.status === 401 && !path.startsWith('/auth/')) onUnauthorized()
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Что-то пошло не так', data.fields ?? {})
  return data as T
}
