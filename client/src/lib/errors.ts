import { ApiError } from '../api'

// у ApiError сообщение уже человеческое, с сервера; у остального (упал JS) — своё
export const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback)
