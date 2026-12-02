import { execSync } from 'node:child_process'
import path from 'node:path'

import { TEST_DATABASE_URL } from './dbUrl'

// Каждый прогон — с чистой базы и через те же миграции, что и прод
export default function setup() {
  const cwd = path.resolve(__dirname, '..')
  const env = { ...process.env, DATABASE_URL: TEST_DATABASE_URL }
  try {
    // базы ещё может не быть — тогда её создаст migrate deploy
    execSync(`npx prisma db execute --url "${TEST_DATABASE_URL}" --stdin`, {
      cwd,
      env,
      input: 'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;',
      stdio: ['pipe', 'ignore', 'ignore'],
    })
  } catch {
    // первая установка
  }
  execSync('npx prisma migrate deploy', { cwd, env, stdio: 'ignore' })
}
