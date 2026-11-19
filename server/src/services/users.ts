import { prisma } from '../db'
import { notFound } from '../lib/errors'
import { levelInfo } from '../lib/levels'
import { asRole } from '../lib/roles'
import { likeSafe } from '../lib/search'
import { blockBetween, notBlockedWith } from './blocks'

// passwordHash и email наружу никогда не уходят — всегда выбираем поля явно
const publicSelect = {
  id: true,
  username: true,
  bio: true,
  xp: true,
  role: true,
  avatarVersion: true,
  city: { select: { id: true, name: true } },
  interests: { select: { interest: { select: { id: true, slug: true, name: true } } } },
} as const

type PublicUserRow = {
  id: number
  username: string
  bio: string
  xp: number
  role: string
  avatarVersion: number
  city: { id: number; name: string } | null
  interests: { interest: { id: number; slug: string; name: string } }[]
}

export function toPublicUser(u: PublicUserRow) {
  return {
    id: u.id,
    username: u.username,
    bio: u.bio,
    avatarVersion: u.avatarVersion,
    city: u.city,
    interests: u.interests.map((i) => i.interest),
    role: asRole(u.role),
    level: levelInfo(u.xp, u.role),
  }
}

export async function getMe(userId: number) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { ...publicSelect, email: true, onboardingStep: true },
  })
  if (!user) throw notFound('Пользователь не найден')
  const hasAvatar = (await prisma.user.count({ where: { id: userId, avatar: { not: null } } })) > 0
  return { ...toPublicUser(user), email: user.email, onboardingStep: user.onboardingStep, hasAvatar }
}

export async function getProfile(viewerId: number, username: string) {
  const user = await prisma.user.findFirst({ where: { username, blockedAt: null }, select: publicSelect })
  if (!user) throw notFound('Пользователь не найден')
  const block = await blockBetween(viewerId, user.id)
  if (block === 'peer') throw notFound('Пользователь не найден')
  return { ...toPublicUser(user), blockedByMe: block === 'me' }
}

// Игроки из того же города, сначала те, у кого больше общих интересов
export async function suggestPlayers(userId: number) {
  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { cityId: true, interests: { select: { interestId: true } } },
  })
  if (!me?.cityId) return []

  const myInterests = new Set(me.interests.map((i) => i.interestId))
  const users = await prisma.user.findMany({
    where: { cityId: me.cityId, id: { not: userId }, onboardingStep: 'done', blockedAt: null, ...notBlockedWith(userId) },
    select: publicSelect,
    orderBy: { lastSeenAt: 'desc' },
    take: 200,
  })

  return users
    .map((u) => {
      const user = toPublicUser(u)
      const common = user.interests.filter((i) => myInterests.has(i.id))
      return { ...user, commonInterests: common.map((i) => i.id) }
    })
    .sort((a, b) => b.commonInterests.length - a.commonInterests.length)
    .slice(0, 50)
}

export async function searchUsers(userId: number, query: string) {
  const q = query.toLowerCase()
  const { literal, needsCheck } = likeSafe(q)
  const users = await prisma.user.findMany({
    where: { username: { contains: literal }, id: { not: userId }, blockedAt: null, ...notBlockedWith(userId) },
    select: publicSelect,
    take: needsCheck ? 500 : 20,
  })
  return (needsCheck ? users.filter((u) => u.username.includes(q)).slice(0, 20) : users).map(toPublicUser)
}

export const ONBOARDING_STEPS = ['city', 'interests', 'tutorial', 'done'] as const

// Двигаем шаг только вперёд и только с текущего — если юзер потом
// меняет город в профиле, онбординг заново не включается
export async function advanceOnboarding(userId: number, from: (typeof ONBOARDING_STEPS)[number]) {
  const next = ONBOARDING_STEPS[ONBOARDING_STEPS.indexOf(from) + 1]
  await prisma.user.updateMany({
    where: { id: userId, onboardingStep: from },
    data: { onboardingStep: next },
  })
}
