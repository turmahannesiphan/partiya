import type { Request } from 'express'
import rateLimit from 'express-rate-limit'

import { config } from '../config'

type LimitOptions = {
  windowMs: number
  limit: number
  message: string
  key?: (req: Request) => string
  skipSuccessful?: boolean
}

// в тестах лимиты почти выключены, иначе соседние тесты упираются друг в друга
export function limiter({ windowMs, limit, message, key, skipSuccessful = false }: LimitOptions) {
  return rateLimit({
    windowMs,
    limit: config.isTest ? 1000 : limit,
    skipSuccessfulRequests: skipSuccessful,
    keyGenerator: key,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: message },
  })
}

export const byUser = (req: Request) => `user:${req.userId}`

// Лимит на создание игр и групп — по пользователю, а не по IP: за одним NAT
// может сидеть целый клуб, а спамер с одного аккаунта упирается сразу
export const createLimiter = limiter({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  key: byUser,
  message: 'Слишком много новых игр и групп за час, попробуй позже',
})
