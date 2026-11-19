import { Prisma, PrismaClient } from '@prisma/client'

export const prisma = new PrismaClient()

export function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

// serializable-транзакция не смогла завершиться из-за параллельной записи
export function isWriteConflict(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034'
}

// запись, которую удаляем или обновляем, уже исчезла
export function isNotFound(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025'
}
