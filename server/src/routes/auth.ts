import { Router } from 'express'
import { z } from 'zod'

import { isUniqueViolation, prisma } from '../db'
import { badRequest, conflict, forbidden, unauthorized } from '../lib/errors'
import { hashPassword, verifyPassword } from '../lib/password'
import { createSession, deleteOtherSessions, deleteSession, SESSION_COOKIE, sessionCookieOptions } from '../lib/session'
import { emailSchema, passwordSchema, usernameSchema } from '../lib/validation'
import { currentUser, requireAuth } from '../middleware/auth'
import { byUser, limiter } from '../middleware/rateLimit'
import { getMe } from '../services/users'
import { disconnectSession } from '../socket/realtime'

export const authRouter = Router()

const MIN15 = 15 * 60 * 1000

const authLimiter = limiter({ windowMs: MIN15, limit: 20, message: 'Слишком много попыток, попробуй позже' })

// Успешные входы не считаем — лимит нужен против перебора пароля
const loginLimiter = limiter({
  windowMs: MIN15,
  limit: 10,
  skipSuccessful: true,
  message: 'Слишком много неудачных попыток, подожди 15 минут',
})

// Ключ — логин вместе с IP. Только по логину было нельзя: любой мог ввести 20 раз
// неверный пароль к чужому нику, и хозяин 15 минут не мог зайти
const accountLoginLimiter = limiter({
  windowMs: MIN15,
  limit: 5,
  skipSuccessful: true,
  key: (req) => `login:${req.ip}:${String(req.body?.login ?? '').trim().toLowerCase().slice(0, 254)}`,
  message: 'Слишком много неудачных попыток входа в этот аккаунт, подожди 15 минут',
})

// ник проверяется на каждый ввод, поэтому лимит мягкий
const usernameLimiter = limiter({ windowMs: MIN15, limit: 300, message: 'Слишком много проверок, попробуй позже' })

const registerSchema = z
  .object({
    email: emailSchema,
    username: usernameSchema,
    password: passwordSchema,
    passwordConfirm: z.string(),
  })
  .refine((d) => d.password === d.passwordConfirm, {
    path: ['passwordConfirm'],
    message: 'Пароли не совпадают',
  })

const loginSchema = z.object({
  login: z.string().trim().toLowerCase().min(1).max(254),
  password: z.string().min(1).max(200),
})

authRouter.post('/register', authLimiter, async (req, res) => {
  const data = registerSchema.parse(req.body)

  const taken = await prisma.user.findFirst({
    where: { OR: [{ email: data.email }, { username: data.username }] },
    select: { email: true, username: true },
  })
  if (taken) {
    const fields: Record<string, string> = {}
    if (taken.email === data.email) fields.email = 'Этот email уже зарегистрирован'
    if (taken.username === data.username) fields.username = 'Этот ник уже занят'
    throw conflict('Аккаунт уже существует', fields)
  }

  const passwordHash = await hashPassword(data.password)
  let userId: number
  try {
    const user = await prisma.user.create({
      data: { email: data.email, username: data.username, passwordHash },
    })
    userId = user.id
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('Email или ник уже заняты')
    throw err
  }

  const token = await createSession(userId)
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions())
  res.status(201).json({ user: await getMe(userId) })
})

authRouter.post('/login', loginLimiter, accountLoginLimiter, async (req, res) => {
  const { login, password } = loginSchema.parse(req.body)

  const user = await prisma.user.findUnique({
    where: login.includes('@') ? { email: login } : { username: login },
    select: { id: true, passwordHash: true, blockedAt: true },
  })

  const ok = await verifyPassword(password, user?.passwordHash)
  // одна и та же ошибка, чтобы нельзя было проверить, есть ли такой логин
  if (!user || !ok) throw unauthorized('Неверный логин или пароль')
  // о блокировке говорим только тому, кто знает пароль
  if (user.blockedAt) throw forbidden('Аккаунт заблокирован администратором')

  const token = await createSession(user.id)
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions())
  res.json({ user: await getMe(user.id) })
})

authRouter.post('/logout', async (req, res) => {
  if (req.sessionId) {
    await deleteSession(req.sessionId)
    disconnectSession(req.sessionId)
  }
  const { maxAge: _maxAge, ...opts } = sessionCookieOptions()
  res.clearCookie(SESSION_COOKIE, opts)
  res.status(204).end()
})

const passwordChangeLimiter = limiter({
  windowMs: MIN15,
  limit: 5,
  skipSuccessful: true,
  key: byUser,
  message: 'Слишком много попыток, подожди 15 минут',
})

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Введи текущий пароль').max(200),
    password: passwordSchema,
    passwordConfirm: z.string(),
  })
  .refine((d) => d.password === d.passwordConfirm, {
    path: ['passwordConfirm'],
    message: 'Пароли не совпадают',
  })
  .refine((d) => d.password !== d.currentPassword, {
    path: ['password'],
    message: 'Новый пароль совпадает со старым',
  })

async function logoutOtherDevices(userId: number, sessionId: number) {
  const ids = await deleteOtherSessions(userId, sessionId)
  ids.forEach(disconnectSession)
  return ids.length
}

// старый пароль мог утечь, так что остальные устройства выкидываем
authRouter.post('/password', requireAuth, passwordChangeLimiter, async (req, res) => {
  const me = currentUser(req)
  const data = changePasswordSchema.parse(req.body)
  const user = await prisma.user.findUniqueOrThrow({ where: { id: me.id }, select: { passwordHash: true } })
  // 400, а не 401 — это ошибка в поле формы, а не конец сессии
  if (!(await verifyPassword(data.currentPassword, user.passwordHash))) {
    throw badRequest('Неверный текущий пароль', { currentPassword: 'Неверный пароль' })
  }

  await prisma.user.update({ where: { id: me.id }, data: { passwordHash: await hashPassword(data.password) } })
  await logoutOtherDevices(me.id, req.sessionId!)
  res.status(204).end()
})

authRouter.post('/logout-others', requireAuth, async (req, res) => {
  res.json({ count: await logoutOtherDevices(currentUser(req).id, req.sessionId!) })
})

authRouter.get('/me', requireAuth, async (req, res) => {
  res.json({ user: await getMe(currentUser(req).id) })
})

authRouter.get('/username-available', usernameLimiter, async (req, res) => {
  const parsed = usernameSchema.safeParse(req.query.username)
  if (!parsed.success) {
    res.json({ available: false, reason: parsed.error.issues[0].message })
    return
  }
  const user = await prisma.user.findUnique({ where: { username: parsed.data }, select: { id: true } })
  res.json({ available: !user, reason: user ? 'Этот ник уже занят' : null })
})
