// Создаёт администратора из ADMIN_USERNAME / ADMIN_EMAIL / ADMIN_PASSWORD в server/.env.
// Если такой ник уже есть — делает его админом и меняет пароль. Запуск: npm run admin:create
// С --if-missing (так зовёт сервер при старте на хостинге) только создаёт админа, если его ещё нет,
// а без переменных молча выходит — иначе каждый перезапуск выкидывал бы админа из сессий
import 'dotenv/config'

import { z } from 'zod'

import { prisma } from '../src/db'
import { hashPassword } from '../src/lib/password'
import { emailSchema, passwordSchema } from '../src/lib/validation'

// Тот же формат ника, что при регистрации, но служебные имена (admin и т.п.) здесь разрешены
const schema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,20}$/, 'ADMIN_USERNAME: 3–20 символов, латиница, цифры и _'),
  email: emailSchema,
  password: passwordSchema,
})

const ifMissing = process.argv.includes('--if-missing')

async function main() {
  if (ifMissing && !process.env.ADMIN_USERNAME) return
  const parsed = schema.safeParse({
    username: process.env.ADMIN_USERNAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  })
  if (!parsed.success) {
    console.error('Заполни в server/.env ADMIN_USERNAME, ADMIN_EMAIL и ADMIN_PASSWORD:')
    for (const issue of parsed.error.issues) console.error(`  ${issue.path.join('.')}: ${issue.message}`)
    process.exit(1)
  }
  const { username, email, password } = parsed.data
  if (ifMissing && (await prisma.user.findUnique({ where: { username }, select: { id: true } }))) return
  const passwordHash = await hashPassword(password)

  const byEmail = await prisma.user.findUnique({ where: { email }, select: { username: true } })
  if (byEmail && byEmail.username !== username) {
    console.error(`Email ${email} уже занят пользователем ${byEmail.username}`)
    process.exit(1)
  }

  const user = await prisma.user.upsert({
    where: { username },
    create: { username, email, passwordHash, role: 'admin', onboardingStep: 'done' },
    update: { email, passwordHash, role: 'admin', blockedAt: null },
  })
  // смена пароля — выкидываем старые сессии
  await prisma.session.deleteMany({ where: { userId: user.id } })

  console.log(`Готово: ${username} — администратор. Вход: ${username} или ${email} и пароль из .env`)
  console.log('Пароль больше не нужен в .env — его можно оттуда удалить.')
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
