import type { NextFunction, Request, Response } from 'express'

import { isAllowedOrigin } from '../config'
import { forbidden, notFound, unauthorized } from '../lib/errors'
import { findSession, SESSION_COOKIE } from '../lib/session'

export async function loadSession(req: Request, _res: Response, next: NextFunction) {
  const session = await findSession(req.cookies?.[SESSION_COOKIE])
  if (session) {
    req.userId = session.userId
    req.username = session.user.username
    req.userRole = session.user.role
    req.sessionId = session.id
  }
  next()
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.userId) throw unauthorized()
  next()
}

// Защита от CSRF поверх SameSite=Lax: изменяющие запросы принимаем
// только с нашего фронта. Без Origin приходят curl и тесты — их пускаем,
// у них всё равно нет чужой cookie.
export function checkOrigin(req: Request, _res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next()

  const origin = req.headers.origin
  if (origin && !isAllowedOrigin(origin)) {
    throw forbidden('Запрос с недоверенного источника')
  }
  next()
}

export function currentUser(req: Request) {
  if (!req.userId || !req.username) throw unauthorized()
  return { id: req.userId, username: req.username, role: req.userRole ?? 'user' }
}

// Для роутов модерации: чужим отвечаем 404, а не 403 — не светим, что такие есть
export function requireRole(check: (role: string) => boolean) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.userRole || !check(req.userRole)) throw notFound()
    next()
  }
}
