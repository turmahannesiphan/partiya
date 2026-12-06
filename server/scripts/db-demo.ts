// Прогоняет prisma/demo.sql через psql на базе из DATABASE_URL.
// psql не понимает параметр ?schema= от Prisma, поэтому убираем его
import { spawnSync } from 'node:child_process'

const url = process.env.DATABASE_URL
if (!url) {
  console.error('Нет DATABASE_URL — проверь server/.env')
  process.exit(1)
}
const clean = new URL(url)
clean.searchParams.delete('schema')

const res = spawnSync('psql', [clean.toString(), '-v', 'ON_ERROR_STOP=1', '-f', 'prisma/demo.sql'], { stdio: 'inherit' })
if (res.error) {
  console.error('Не найден psql. На маке: brew install postgresql')
  process.exit(1)
}
process.exit(res.status ?? 1)
