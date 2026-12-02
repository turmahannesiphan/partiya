import type { Prisma } from '@prisma/client'

import { prisma } from '../db'
import { badRequest, notFound } from '../lib/errors'
import { levelInfo } from '../lib/levels'
import { asRole } from '../lib/roles'
import { likeSafe } from '../lib/search'
import { disconnectUser } from '../socket/realtime'
import { deleteConversation } from './chat'

const userSelect = {
  id: true,
  username: true,
  email: true,
  role: true,
  xp: true,
  blockedAt: true,
  createdAt: true,
  lastSeenAt: true,
} satisfies Prisma.UserSelect

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>

function toAdminUser(u: UserRow) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    role: asRole(u.role),
    level: levelInfo(u.xp, u.role),
    blockedAt: u.blockedAt,
    createdAt: u.createdAt,
    lastSeenAt: u.lastSeenAt,
  }
}

// В отличие от обычного поиска — с заблокированными и с email
export async function listUsers(query: string | undefined) {
  if (!query) {
    const users = await prisma.user.findMany({ orderBy: { createdAt: 'desc' }, take: 100, select: userSelect })
    return users.map(toAdminUser)
  }
  const q = query.toLowerCase()
  const { literal, needsCheck } = likeSafe(q)
  const users = await prisma.user.findMany({
    where: { OR: [{ username: { contains: literal } }, { email: { contains: literal } }] },
    orderBy: { createdAt: 'desc' },
    take: needsCheck ? 500 : 100,
    select: userSelect,
  })
  const found = needsCheck ? users.filter((u) => u.username.includes(q) || u.email.includes(q)).slice(0, 100) : users
  return found.map(toAdminUser)
}

async function findTarget(adminId: number, userId: number) {
  if (adminId === userId) throw badRequest('Это ты сам')
  const user = await prisma.user.findUnique({ where: { id: userId }, select: userSelect })
  if (!user) throw notFound('Пользователь не найден')
  if (user.role === 'admin') throw badRequest('Администратора изменить нельзя')
  return user
}

export async function setBlocked(adminId: number, userId: number, blocked: boolean) {
  await findTarget(adminId, userId)
  const user = await prisma.user.update({
    where: { id: userId },
    data: { blockedAt: blocked ? new Date() : null },
    select: userSelect,
  })
  if (blocked) {
    // выкидываем со всех устройств сразу, а не когда истечёт cookie
    await prisma.session.deleteMany({ where: { userId } })
    disconnectUser(userId)
  }
  return toAdminUser(user)
}

export async function setRole(adminId: number, userId: number, role: 'user' | 'moderator') {
  await findTarget(adminId, userId)
  const user = await prisma.user.update({ where: { id: userId }, data: { role }, select: userSelect })
  return toAdminUser(user)
}

export async function listAllGames() {
  const games = await prisma.game.findMany({
    orderBy: { startsAt: 'desc' },
    take: 200,
    include: {
      host: { select: { id: true, username: true } },
      city: { select: { id: true, name: true } },
      conversation: { select: { _count: { select: { members: true } } } },
    },
  })
  return games.map((g) => ({
    id: g.id,
    title: g.title,
    startsAt: g.startsAt,
    host: g.host,
    city: g.city,
    playersCount: g.conversation._count.members,
    maxPlayers: g.maxPlayers,
    conversationId: g.conversationId,
  }))
}

export async function listAllGroups() {
  const groups = await prisma.group.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: {
      owner: { select: { id: true, username: true } },
      city: { select: { id: true, name: true } },
      conversation: { select: { _count: { select: { members: true } } } },
    },
  })
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    createdAt: g.createdAt,
    owner: g.owner,
    city: g.city,
    membersCount: g.conversation._count.members,
    conversationId: g.conversationId,
  }))
}

export async function deleteGame(gameId: number) {
  const game = await prisma.game.findUnique({ where: { id: gameId }, select: { conversationId: true } })
  if (!game) throw notFound('Игра не найдена')
  await deleteConversation(game.conversationId)
}

export async function deleteGroup(groupId: number) {
  const group = await prisma.group.findUnique({ where: { id: groupId }, select: { conversationId: true } })
  if (!group) throw notFound('Группа не найдена')
  await deleteConversation(group.conversationId)
}

type LocationInput = {
  name: string
  address: string
  kind: string
  description: string
  lat: number
  lng: number
  recommended: boolean
  cityId: number
}

export async function listLocations(cityId?: number) {
  return prisma.location.findMany({
    where: cityId ? { cityId } : {},
    orderBy: [{ cityId: 'asc' }, { name: 'asc' }],
    include: { city: { select: { id: true, name: true } } },
  })
}

async function assertCity(cityId: number) {
  const city = await prisma.city.findUnique({ where: { id: cityId }, select: { id: true } })
  if (!city) throw badRequest('Такого города нет', { cityId: 'Выбери город' })
}

export async function createLocation(input: LocationInput) {
  await assertCity(input.cityId)
  return prisma.location.create({ data: input, include: { city: { select: { id: true, name: true } } } })
}

export async function updateLocation(locationId: number, input: LocationInput) {
  await assertCity(input.cityId)
  const exists = await prisma.location.findUnique({ where: { id: locationId }, select: { id: true } })
  if (!exists) throw notFound('Площадка не найдена')
  return prisma.location.update({ where: { id: locationId }, data: input, include: { city: { select: { id: true, name: true } } } })
}

// игры на этой площадке не удаляются — у них просто пропадает место (onDelete: SetNull)
export async function deleteLocation(locationId: number) {
  const { count } = await prisma.location.deleteMany({ where: { id: locationId } })
  if (!count) throw notFound('Площадка не найдена')
}
