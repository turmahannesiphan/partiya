import type { Prisma } from '@prisma/client'
import { isUniqueViolation, prisma } from '../db'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors'
import { likeSafe, searchKey } from '../lib/search'
import { joinConversation } from '../socket/realtime'
import { deleteConversation } from './admin'
import { joinedSet, postSystemMessage, removeMember } from './chat'
import { awardXp } from './xp'

const groupInclude = {
  owner: { select: { id: true, username: true } },
  city: { select: { id: true, name: true } },
  conversation: { select: { _count: { select: { members: true } } } },
} satisfies Prisma.GroupInclude

type GroupRow = Prisma.GroupGetPayload<{ include: typeof groupInclude }>

function toGroupDto(g: GroupRow, joined: boolean) {
  return {
    id: g.id,
    name: g.name,
    description: g.description,
    owner: g.owner,
    city: g.city,
    membersCount: g.conversation._count.members,
    joined,
    conversationId: g.conversationId,
  }
}

export async function listGroups(userId: number, opts: { cityId?: number; q?: string }) {
  const key = opts.q ? searchKey(opts.q) : ''
  const { literal, needsCheck } = likeSafe(key)
  let groups = await prisma.group.findMany({
    where: {
      ...(opts.cityId ? { cityId: opts.cityId } : {}),
      ...(literal ? { searchName: { contains: literal } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: needsCheck ? 500 : 100,
    include: groupInclude,
  })
  if (needsCheck) groups = groups.filter((g) => g.searchName.includes(key)).slice(0, 100)
  const joined = await joinedSet(userId, groups.map((g) => g.conversationId))
  return groups.map((g) => toGroupDto(g, joined.has(g.conversationId)))
}

export async function getGroup(userId: number, groupId: number) {
  const group = await prisma.group.findUnique({ where: { id: groupId }, include: groupInclude })
  if (!group) throw notFound('Группа не найдена')
  const joined = await joinedSet(userId, [group.conversationId])
  return toGroupDto(group, joined.has(group.conversationId))
}

export async function createGroup(userId: number, input: { name: string; description: string }) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { cityId: true } })

  const group = await prisma.group.create({
    data: {
      name: input.name,
      searchName: searchKey(input.name),
      description: input.description,
      city: user.cityId ? { connect: { id: user.cityId } } : undefined,
      owner: { connect: { id: userId } },
      conversation: {
        create: { type: 'group', members: { create: { userId, role: 'owner' } } },
      },
    },
    include: groupInclude,
  })

  joinConversation([userId], group.conversationId)
  await awardXp(userId, 'createGroup', group.id)
  return toGroupDto(group, true)
}

export async function joinGroup(userId: number, username: string, groupId: number) {
  const group = await prisma.group.findUnique({ where: { id: groupId } })
  if (!group) throw notFound('Группа не найдена')

  // Без предварительной проверки: при двойном клике два запроса прошли бы её оба,
  // поэтому полагаемся на первичный ключ участника
  try {
    await prisma.conversationMember.create({ data: { conversationId: group.conversationId, userId } })
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('Ты уже в группе')
    throw err
  }
  joinConversation([userId], group.conversationId)
  await awardXp(userId, 'joinGroup', group.id)
  await postSystemMessage(group.conversationId, `${username} теперь в группе`)
  return getGroup(userId, groupId)
}

export async function leaveGroup(userId: number, username: string, groupId: number) {
  const group = await prisma.group.findUnique({ where: { id: groupId } })
  if (!group) throw notFound('Группа не найдена')
  if (group.ownerId === userId) throw badRequest('Создатель не может покинуть группу')

  const left = await removeMember(userId, group.conversationId, `${username} покидает группу`)
  if (!left) throw badRequest('Ты не состоишь в группе')
  return getGroup(userId, groupId)
}

export async function deleteOwnGroup(userId: number, groupId: number) {
  const group = await prisma.group.findUnique({ where: { id: groupId }, select: { ownerId: true, conversationId: true } })
  if (!group) throw notFound('Группа не найдена')
  if (group.ownerId !== userId) throw forbidden('Удалить группу может только создатель')
  await deleteConversation(group.conversationId)
}
