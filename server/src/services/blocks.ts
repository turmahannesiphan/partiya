import { prisma } from '../db'
import { badRequest, notFound } from '../lib/errors'

// Фильтр для выборок пользователей: прячем тех, кого я заблокировал, и тех, кто заблокировал меня
export const notBlockedWith = (userId: number) => ({
  blockedBy: { none: { blockerId: userId } },
  blocking: { none: { blockedId: userId } },
})

// 'me' — я заблокировал собеседника, 'peer' — он меня
export async function blockBetween(userId: number, peerId: number): Promise<'me' | 'peer' | null> {
  const rows = await prisma.userBlock.findMany({
    where: {
      OR: [
        { blockerId: userId, blockedId: peerId },
        { blockerId: peerId, blockedId: userId },
      ],
    },
    select: { blockerId: true },
  })
  if (rows.some((r) => r.blockerId === userId)) return 'me'
  return rows.length ? 'peer' : null
}

export async function blockUser(userId: number, targetId: number) {
  if (userId === targetId) throw badRequest('Нельзя заблокировать себя')
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } })
  if (!target) throw notFound('Пользователь не найден')
  await prisma.userBlock.upsert({
    where: { blockerId_blockedId: { blockerId: userId, blockedId: targetId } },
    create: { blockerId: userId, blockedId: targetId },
    update: {},
  })
}

export async function unblockUser(userId: number, targetId: number) {
  await prisma.userBlock.deleteMany({ where: { blockerId: userId, blockedId: targetId } })
}
