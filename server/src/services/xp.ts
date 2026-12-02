import { Prisma } from '@prisma/client'

import { isUniqueViolation, isWriteConflict,prisma } from '../db'
import { XP_DAILY_LIMITS, XP_REWARDS, type XpReason } from '../lib/levels'

const DAY_MS = 24 * 60 * 60 * 1000

// Возвращает true, если опыт реально начислен (а не был начислен раньше или упёрся в дневной лимит)
export async function awardXp(userId: number, reason: XpReason, refId = 0) {
  const limit = XP_DAILY_LIMITS[reason]
  const amount = XP_REWARDS[reason]
  try {
    // проверка лимита и запись в одной транзакции, чтобы параллельные запросы не проскочили лимит
    return await prisma.$transaction(
      async (tx) => {
        if (limit !== undefined) {
          const today = await tx.xpEvent.count({
            where: { userId, reason, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
          })
          if (today >= limit) return false
        }
        await tx.xpEvent.create({ data: { userId, reason, refId, amount } })
        await tx.user.update({ where: { id: userId }, data: { xp: { increment: amount } } })
        return true
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
  } catch (err) {
    if (isUniqueViolation(err) || isWriteConflict(err)) return false
    throw err
  }
}
