import type { Request } from 'express'
import rateLimit from 'express-rate-limit'

import { config } from '../config'

type LimitOptions = {
  windowMs: number
  limit: number
  message: string
  key?: (req: Request) => string
  skip?: (req: Request) => boolean
  skipSuccessful?: boolean
}

// в тестах лимиты почти выключены, иначе соседние тесты упираются друг в друга
export function limiter({ windowMs, limit, message, key, skip, skipSuccessful = false }: LimitOptions) {
  return rateLimit({
    windowMs,
    limit: config.isTest ? 1000 : limit,
    skipSuccessfulRequests: skipSuccessful,
    keyGenerator: key,
    skip,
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

// Общий потолок на всё API — от скриптов, которые долбят списки и поиск.
// Живой человек со всеми аватарками на странице не набирает и сотни в минуту
export const apiIpLimiter = limiter({
  windowMs: 60 * 1000,
  limit: 600,
  message: 'Слишком много запросов, подожди минуту',
})

export const apiUserLimiter = limiter({
  windowMs: 60 * 1000,
  limit: 300,
  key: byUser,
  skip: (req) => !req.userId,
  message: 'Слишком много запросов, подожди минуту',
})
