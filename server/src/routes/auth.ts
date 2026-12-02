import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { config } from '../config'
import { isUniqueViolation, prisma } from '../db'
import { badRequest, conflict, forbidden, unauthorized } from '../lib/errors'
import { hashPassword, verifyPassword } from '../lib/password'
import { createSession, deleteOtherSessions, deleteSession, SESSION_COOKIE, sessionCookieOptions } from '../lib/session'
import { emailSchema, passwordSchema, usernameSchema } from '../lib/validation'
import { requireAuth } from '../middleware/auth'
import { getMe } from '../services/users'
import { disconnectSession } from '../socket/realtime'

export const authRouter = Router()

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много попыток, попробуй позже' },
})

// Успешные входы не считаем — лимит нужен против перебора пароля
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много неудачных попыток, подожди 15 минут' },
})

// Второй лимит — на сам аккаунт: перебор одного пароля с многих IP он тоже остановит,
// и не зависит от того, правильно ли настроен TRUST_PROXY за прокси хостинга
const accountLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 20,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `login:${String(req.body?.login ?? '').trim().toLowerCase().slice(0, 254)}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много неудачных попыток входа в этот аккаунт, подожди 15 минут' },
})

// Проверка ника дёргается на каждый ввод — у неё свой, мягкий лимит
const usernameLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много проверок, попробуй позже' },
})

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

// Неверный текущий пароль — тот же перебор, что и при входе, только из чужой открытой сессии
const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 5,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `user:${req.userId}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много попыток, подожди 15 минут' },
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

// Старый пароль мог утечь — поэтому после смены выкидываем все остальные устройства
authRouter.post('/password', requireAuth, passwordChangeLimiter, async (req, res) => {
  const data = changePasswordSchema.parse(req.body)
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! }, select: { passwordHash: true } })
  // 400, а не 401: клиент на 401 считает, что сессия кончилась, и выкидывает на вход
  if (!(await verifyPassword(data.currentPassword, user.passwordHash))) {
    throw badRequest('Неверный текущий пароль', { currentPassword: 'Неверный пароль' })
  }

  await prisma.user.update({ where: { id: req.userId! }, data: { passwordHash: await hashPassword(data.password) } })
  await logoutOtherDevices(req.userId!, req.sessionId!)
  res.status(204).end()
})

authRouter.post('/logout-others', requireAuth, async (req, res) => {
  res.json({ count: await logoutOtherDevices(req.userId!, req.sessionId!) })
})

authRouter.get('/me', requireAuth, async (req, res) => {
  res.json({ user: await getMe(req.userId!) })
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
