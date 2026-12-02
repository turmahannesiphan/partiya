import type { Prisma } from '@prisma/client'

import { isNotFound, isUniqueViolation, prisma } from '../db'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors'
import { levelInfo } from '../lib/levels'
import { isStaff } from '../lib/roles'
import { closeConversation, emitToConversation, joinConversation, leaveConversation } from '../socket/realtime'
import { blockBetween } from './blocks'

export const MAX_MESSAGE_LENGTH = 2000
const PAGE_SIZE = 50

export const REACTIONS = ['👍', '❤️', '😂', '🎲', '🔥', '😮'] as const

const messageInclude = {
  sender: { select: { id: true, username: true } },
  replyTo: { select: { id: true, body: true, deletedAt: true, sender: { select: { username: true } } } },
  reactions: { select: { emoji: true, userId: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.MessageInclude

type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>

export function toMessageDto(m: MessageRow) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    body: m.deletedAt ? '' : m.body,
    kind: m.kind,
    clientId: m.clientId,
    createdAt: m.createdAt,
    deleted: !!m.deletedAt,
    sender: m.sender,
    replyTo: m.replyTo
      ? { id: m.replyTo.id, body: m.replyTo.deletedAt ? '' : m.replyTo.body, deleted: !!m.replyTo.deletedAt, sender: m.replyTo.sender }
      : null,
    reactions: groupReactions(m.reactions),
  }
}

function groupReactions(rows: { emoji: string; userId: number }[]) {
  const byEmoji = new Map<string, number[]>()
  for (const r of rows) byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) ?? []), r.userId])
  return [...byEmoji].map(([emoji, userIds]) => ({ emoji, userIds }))
}

export async function getMembership(userId: number, conversationId: number) {
  return prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  })
}

export async function assertMember(userId: number, conversationId: number) {
  const member = await getMembership(userId, conversationId)
  // Не говорим «нет доступа» — так нельзя перебором узнать, какие чаты существуют
  if (!member) throw notFound('Чат не найден')
  return member
}

type Viewer = { id: number; role: string }

// Читать чат могут участники. Модерация видит ещё чаты групп и игр,
// но не личные переписки — жалоб на них нет, а переписка приватная
async function assertCanRead(viewer: Viewer, conversationId: number) {
  const member = await getMembership(viewer.id, conversationId)
  if (member) return member
  if (isStaff(viewer.role)) {
    const c = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { type: true } })
    if (c && c.type !== 'direct') return null
  }
  throw notFound('Чат не найден')
}

// В каких из этих чатов состоит пользователь — для флага joined у игр и групп
export async function joinedSet(userId: number, conversationIds: number[]) {
  const rows = await prisma.conversationMember.findMany({
    where: { userId, conversationId: { in: conversationIds } },
    select: { conversationId: true },
  })
  return new Set(rows.map((r) => r.conversationId))
}

// Выход из чата игры или группы: убрать участника, отцепить его сокеты, сообщить остальным.
// false — пользователь и так не был участником
export async function removeMember(userId: number, conversationId: number, notice: string) {
  const { count } = await prisma.conversationMember.deleteMany({ where: { conversationId, userId } })
  if (count === 0) return false
  leaveConversation(userId, conversationId)
  await postSystemMessage(conversationId, notice)
  return true
}

// Игра или группа удаляются каскадом вместе с чатом
export async function deleteConversation(conversationId: number) {
  await prisma.conversation.delete({ where: { id: conversationId } })
  closeConversation(conversationId)
}

export async function listConversations(userId: number) {
  const memberships = await prisma.conversationMember.findMany({
    where: { userId },
    orderBy: { conversation: { lastMessageAt: 'desc' } },
    include: {
      conversation: {
        include: {
          // для лички это собеседник, для групп нам он не нужен
          members: {
            where: { userId: { not: userId } },
            take: 1,
            select: { lastReadMessageId: true, user: { select: { id: true, username: true, xp: true, role: true } } },
          },
          messages: { orderBy: { id: 'desc' }, take: 1, include: messageInclude },
          group: { select: { id: true, name: true } },
          game: { select: { id: true, title: true, startsAt: true } },
          _count: { select: { members: true } },
        },
      },
    },
  })

  const unread = await unreadCounts(userId)

  return memberships.map((m) => {
    const c = m.conversation
    const peer = c.type === 'direct' ? c.members[0] : undefined
    return {
      id: c.id,
      type: c.type,
      title: peer?.user.username ?? c.group?.name ?? c.game?.title ?? 'Чат',
      peer: peer ? { id: peer.user.id, username: peer.user.username, level: levelInfo(peer.user.xp, peer.user.role).level } : null,
      groupId: c.group?.id ?? null,
      gameId: c.game?.id ?? null,
      gameStartsAt: c.game?.startsAt ?? null,
      memberCount: c._count.members,
      lastMessage: c.messages[0] ? toMessageDto(c.messages[0]) : null,
      lastMessageAt: c.lastMessageAt,
      lastReadMessageId: m.lastReadMessageId,
      unread: unread.get(c.id) ?? 0,
    }
  })
}

// Непрочитанные во всех чатах одним запросом, а не COUNT на каждый чат.
// У каждого участника свой lastReadMessageId, поэтому через groupBy Prisma не выразить.
// senderId <> userId отсекает и свои сообщения, и системные (у них senderId NULL)
async function unreadCounts(userId: number) {
  const rows = await prisma.$queryRaw<{ conversationId: number; unread: bigint | number }[]>`
    SELECT cm."conversationId" AS "conversationId", COUNT(m."id") AS "unread"
    FROM "ConversationMember" cm
    JOIN "Message" m ON m."conversationId" = cm."conversationId" AND m."id" > cm."lastReadMessageId"
    WHERE cm."userId" = ${userId} AND m."senderId" <> ${userId} AND m."deletedAt" IS NULL
    GROUP BY cm."conversationId"
  `
  return new Map(rows.map((r) => [Number(r.conversationId), Number(r.unread)]))
}

export async function getConversation(viewer: Viewer, conversationId: number) {
  const userId = viewer.id
  const membership = await assertCanRead(viewer, conversationId)

  const c = await prisma.conversation.findUniqueOrThrow({
    where: { id: conversationId },
    include: {
      members: {
        orderBy: { joinedAt: 'asc' },
        take: 300,
        include: { user: { select: { id: true, username: true, xp: true, role: true } } },
      },
      group: { select: { id: true, name: true, description: true } },
      game: { select: { id: true, title: true, startsAt: true, maxPlayers: true, gameName: true } },
    },
  })

  const peer = c.type === 'direct' ? c.members.find((m) => m.userId !== userId) : undefined
  return {
    id: c.id,
    type: c.type,
    block: peer && membership ? await blockBetween(userId, peer.userId) : null,
    title: peer?.user.username ?? c.group?.name ?? c.game?.title ?? 'Чат',
    // false — модератор смотрит чужой чат: писать в него нельзя
    isMember: !!membership,
    group: c.group,
    game: c.game,
    members: c.members.map((m) => ({
      id: m.user.id,
      username: m.user.username,
      level: levelInfo(m.user.xp, m.user.role).level,
      role: m.role,
      lastReadMessageId: m.lastReadMessageId,
    })),
  }
}

export async function getMessages(
  viewer: Viewer,
  conversationId: number,
  opts: { before?: number; after?: number; limit?: number },
) {
  await assertCanRead(viewer, conversationId)
  const limit = opts.limit ?? PAGE_SIZE

  // after — догрузка пропущенного после переподключения, идём вперёд
  if (opts.after !== undefined) {
    const rows = await prisma.message.findMany({
      where: { conversationId, id: { gt: opts.after } },
      orderBy: { id: 'asc' },
      take: limit + 1,
      include: messageInclude,
    })
    return { messages: rows.slice(0, limit).map(toMessageDto), hasMore: rows.length > limit }
  }

  const rows = await prisma.message.findMany({
    where: { conversationId, ...(opts.before ? { id: { lt: opts.before } } : {}) },
    orderBy: { id: 'desc' },
    take: limit + 1,
    include: messageInclude,
  })
  const hasMore = rows.length > limit
  return { messages: rows.slice(0, limit).reverse().map(toMessageDto), hasMore }
}

async function assertNotBlocked(userId: number, conversationId: number) {
  const peer = await prisma.conversationMember.findFirst({
    where: { conversationId, userId: { not: userId }, conversation: { type: 'direct' } },
    select: { userId: true },
  })
  if (!peer) return
  const block = await blockBetween(userId, peer.userId)
  if (block === 'me') throw forbidden('Этот игрок у тебя в блоке')
  if (block === 'peer') throw forbidden('Игрок ограничил личные сообщения')
}

export async function sendMessage(
  userId: number,
  conversationId: number,
  rawBody: string,
  clientId: string,
  replyToId: number | null = null,
) {
  const body = rawBody.trim()
  if (!body) throw badRequest('Пустое сообщение')
  // считаем символы, а не UTF-16: эмодзи — один символ
  if ([...body].length > MAX_MESSAGE_LENGTH) throw badRequest(`Максимум ${MAX_MESSAGE_LENGTH} символов`)

  await assertMember(userId, conversationId)
  await assertNotBlocked(userId, conversationId)
  if (replyToId) {
    const target = await prisma.message.findUnique({ where: { id: replyToId }, select: { conversationId: true } })
    if (target?.conversationId !== conversationId) throw badRequest('Сообщение для ответа не найдено')
  }

  // Клиент мог не получить ack и отправить повторно — отдаём уже сохранённое
  const existing = await prisma.message.findUnique({
    where: { senderId_clientId: { senderId: userId, clientId } },
    include: messageInclude,
  })
  if (existing) return { message: toMessageDto(existing), duplicate: true }

  try {
    const message = await prisma.$transaction(async (tx) => {
      const created = await tx.message.create({
        data: { conversationId, senderId: userId, body, clientId, replyToId },
        include: messageInclude,
      })
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: created.createdAt },
      })
      // своё сообщение сразу считаем прочитанным
      await tx.conversationMember.update({
        where: { conversationId_userId: { conversationId, userId } },
        data: { lastReadMessageId: created.id },
      })
      return created
    })
    return { message: toMessageDto(message), duplicate: false }
  } catch (err) {
    // две одинаковые отправки прилетели одновременно
    if (isUniqueViolation(err)) {
      const message = await prisma.message.findUniqueOrThrow({
        where: { senderId_clientId: { senderId: userId, clientId } },
        include: messageInclude,
      })
      return { message: toMessageDto(message), duplicate: true }
    }
    throw err
  }
}

export async function postSystemMessage(conversationId: number, body: string) {
  const message = await prisma.message.create({
    data: { conversationId, body, kind: 'system' },
    include: messageInclude,
  })
  await prisma.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: message.createdAt } })
  emitToConversation(conversationId, 'message:new', toMessageDto(message))
}

export async function markRead(userId: number, conversationId: number, messageId: number) {
  const msg = await prisma.message.findFirst({
    where: { id: messageId, conversationId },
    select: { id: true },
  })
  if (!msg) throw notFound('Сообщение не найдено')

  // только вперёд: старое событие "прочитано" не должно откатить счётчик
  const { count } = await prisma.conversationMember.updateMany({
    where: { conversationId, userId, lastReadMessageId: { lt: messageId } },
    data: { lastReadMessageId: messageId },
  })
  return count > 0
}

export async function openDirect(userId: number, peerId: number) {
  if (userId === peerId) throw badRequest('Нельзя написать самому себе')

  const peer = await prisma.user.findUnique({ where: { id: peerId }, select: { blockedAt: true } })
  if (!peer || peer.blockedAt) throw notFound('Пользователь не найден')
  if ((await blockBetween(userId, peerId)) === 'peer') throw forbidden('Игрок ограничил личные сообщения')

  const directKey = [userId, peerId].sort((a, b) => a - b).join(':')
  const existing = await prisma.conversation.findUnique({ where: { directKey }, select: { id: true } })
  if (existing) return existing.id

  try {
    const conv = await prisma.conversation.create({
      data: {
        type: 'direct',
        directKey,
        members: { create: [{ userId }, { userId: peerId }] },
      },
    })
    joinConversation([userId, peerId], conv.id)
    return conv.id
  } catch (err) {
    if (!isUniqueViolation(err)) throw err
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { directKey } })
    return conv.id
  }
}

// Модерация: текст стираем, строку оставляем — на её id завязаны курсоры
// истории и отметки прочтения. Личные переписки модерация не трогает
export async function deleteMessage(viewer: Viewer, messageId: number) {
  if (!isStaff(viewer.role)) throw notFound('Сообщение не найдено')
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, kind: true, deletedAt: true, conversationId: true, conversation: { select: { type: true } } },
  })
  if (!message || message.conversation.type === 'direct') throw notFound('Сообщение не найдено')
  if (message.kind === 'system') throw badRequest('Системные сообщения не удаляются')
  if (message.deletedAt) throw conflict('Сообщение уже удалено')

  await prisma.message.update({ where: { id: messageId }, data: { deletedAt: new Date(), body: '' } })
  emitToConversation(message.conversationId, 'message:deleted', { conversationId: message.conversationId, messageId })
}

export async function toggleReaction(userId: number, messageId: number, emoji: string) {
  if (!(REACTIONS as readonly string[]).includes(emoji)) throw badRequest('Такой реакции нет')
  const message = await prisma.message.findUnique({ where: { id: messageId }, select: { conversationId: true, kind: true, deletedAt: true } })
  if (!message || message.kind !== 'text' || message.deletedAt) throw notFound('Сообщение не найдено')
  await assertMember(userId, message.conversationId)

  const key = { messageId_userId_emoji: { messageId, userId, emoji } }
  const existing = await prisma.reaction.findUnique({ where: key })
  try {
    if (existing) await prisma.reaction.delete({ where: key })
    else await prisma.reaction.create({ data: { messageId, userId, emoji } })
  } catch (err) {
    // двойной клик: вторая запись упёрлась в первую — итог тот же
    if (!isUniqueViolation(err) && !isNotFound(err)) throw err
  }

  const rows = await prisma.reaction.findMany({ where: { messageId }, select: { emoji: true, userId: true }, orderBy: { createdAt: 'asc' } })
  const reactions = groupReactions(rows)
  emitToConversation(message.conversationId, 'message:reactions', { conversationId: message.conversationId, messageId, reactions })
  return reactions
}
