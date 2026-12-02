import crypto from 'node:crypto'
import type { CookieOptions } from 'express'
import { config } from '../config'
import { prisma } from '../db'

export const SESSION_COOKIE = 'sid'

function hashToken(token: string) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export async function createSession(userId: number) {
  const token = crypto.randomBytes(32).toString('base64url')
  await prisma.session.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + config.sessionTtlMs),
    },
  })
  return token
}

export async function findSession(token: string | undefined) {
  if (!token) return null

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, userId: true, expiresAt: true, user: { select: { username: true, role: true, blockedAt: true } } },
  })
  if (!session) return null
  // при блокировке сессии удаляются, но на всякий случай не пускаем и тут
  if (session.user.blockedAt) return null

  if (session.expiresAt < new Date()) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => {})
    return null
  }
  return session
}

export async function deleteSession(id: number) {
  await prisma.session.deleteMany({ where: { id } })
}

// Все сессии пользователя, кроме текущей. Возвращает id — чтобы отцепить их сокеты
export async function deleteOtherSessions(userId: number, keepId: number) {
  const others = await prisma.session.findMany({ where: { userId, id: { not: keepId } }, select: { id: true } })
  const ids = others.map((s) => s.id)
  if (ids.length) await prisma.session.deleteMany({ where: { id: { in: ids } } })
  return ids
}

export async function deleteExpiredSessions() {
  await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } })
}

export function sessionCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/',
    maxAge: config.sessionTtlMs,
  }
}
