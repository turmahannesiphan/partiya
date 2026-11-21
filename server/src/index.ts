import { createApp } from './app'
import { config } from './config'
import { prisma } from './db'
import { deleteExpiredSessions } from './lib/session'
import { backfillGamePoints } from './services/games'

const { server, io } = createApp()

server.listen(config.port, () => {
  console.log(`API и сокеты на http://localhost:${config.port}`)
})

// Просроченные сессии иначе удаляются только когда с ними кто-то придёт
const cleanup = setInterval(() => {
  deleteExpiredSessions().catch((err) => console.error('session cleanup failed', err))
}, 60 * 60 * 1000)
cleanup.unref()

backfillGamePoints().catch((err) => console.error('game points backfill failed', err))

async function shutdown() {
  clearInterval(cleanup)
  // io.close закрывает и HTTP-сервер; даём текущим запросам 5 секунд
  setTimeout(() => process.exit(1), 5000).unref()
  await new Promise<void>((resolve) => io.close(() => resolve()))
  await prisma.$disconnect()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
