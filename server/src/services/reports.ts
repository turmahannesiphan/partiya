import { prisma } from '../db'
import { badRequest, conflict, notFound } from '../lib/errors'
import { assertMember } from './chat'

type ReportInput = { messageId?: number; userId?: number; reason: string }

export async function createReport(reporterId: number, input: ReportInput) {
  let reportedUserId = input.userId ?? null
  const messageId = input.messageId ?? null

  if (messageId) {
    const message = await prisma.message.findUnique({ where: { id: messageId }, select: { conversationId: true, senderId: true, kind: true } })
    if (!message || message.kind !== 'text') throw notFound('Сообщение не найдено')
    // жаловаться можно только на то, что сам видишь
    await assertMember(reporterId, message.conversationId)
    reportedUserId = message.senderId
  } else if (reportedUserId) {
    const user = await prisma.user.findUnique({ where: { id: reportedUserId }, select: { id: true } })
    if (!user) throw notFound('Пользователь не найден')
  } else {
    throw badRequest('Укажи, на что жалоба')
  }
  if (reportedUserId === reporterId) throw badRequest('На себя жаловаться нельзя')

  const duplicate = await prisma.report.findFirst({
    where: { reporterId, status: 'open', ...(messageId ? { messageId } : { reportedUserId, messageId: null }) },
    select: { id: true },
  })
  if (duplicate) throw conflict('Ты уже пожаловался, модераторы посмотрят')

  await prisma.report.create({ data: { reporterId, reportedUserId, messageId, reason: input.reason } })
}

export async function listReports(status: 'open' | 'resolved') {
  const rows = await prisma.report.findMany({
    where: { status },
    orderBy: { createdAt: status === 'open' ? 'asc' : 'desc' },
    take: 100,
    include: {
      reporter: { select: { id: true, username: true } },
      reportedUser: { select: { id: true, username: true, blockedAt: true } },
      message: { select: { id: true, body: true, deletedAt: true, conversationId: true, conversation: { select: { type: true } } } },
    },
  })
  return rows.map((r) => ({
    id: r.id,
    reason: r.reason,
    status: r.status,
    createdAt: r.createdAt,
    reporter: r.reporter,
    reportedUser: r.reportedUser ? { id: r.reportedUser.id, username: r.reportedUser.username, blocked: !!r.reportedUser.blockedAt } : null,
    message: r.message
      ? {
          id: r.message.id,
          body: r.message.deletedAt ? '' : r.message.body,
          deleted: !!r.message.deletedAt,
          conversationId: r.message.conversationId,
          // личку модерация не открывает — текст виден только в самой жалобе
          isDirect: r.message.conversation.type === 'direct',
        }
      : null,
  }))
}

export async function resolveReport(reportId: number) {
  const { count } = await prisma.report.updateMany({ where: { id: reportId, status: 'open' }, data: { status: 'resolved', resolvedAt: new Date() } })
  if (!count) throw notFound('Жалоба не найдена или уже закрыта')
}
