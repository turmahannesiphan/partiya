import express, { Router } from 'express'
import { z } from 'zod'

import { prisma } from '../db'
import { badRequest } from '../lib/errors'
import { id } from '../lib/validation'
import { currentUser } from '../middleware/auth'
import { advanceOnboarding, getMe } from '../services/users'
import { awardXp } from '../services/xp'

export const meRouter = Router()

meRouter.patch('/city', async (req, res) => {
  const me = currentUser(req)
  const { cityId } = z.object({ cityId: id }).parse(req.body)

  const city = await prisma.city.findUnique({ where: { id: cityId } })
  if (!city) throw badRequest('Такого города нет', { cityId: 'Выбери город из списка' })

  await prisma.user.update({ where: { id: me.id }, data: { cityId } })
  await advanceOnboarding(me.id, 'city')
  res.json({ user: await getMe(me.id) })
})

meRouter.put('/interests', async (req, res) => {
  const me = currentUser(req)
  const { interestIds } = z
    .object({ interestIds: z.array(id).min(1, 'Выбери хотя бы один интерес').max(12, 'Не больше 12') })
    .parse(req.body)

  const unique = [...new Set(interestIds)]
  const found = await prisma.interest.count({ where: { id: { in: unique } } })
  if (found !== unique.length) throw badRequest('Неизвестный интерес')

  await prisma.$transaction([
    prisma.userInterest.deleteMany({ where: { userId: me.id } }),
    prisma.userInterest.createMany({ data: unique.map((interestId) => ({ userId: me.id, interestId })) }),
  ])
  await advanceOnboarding(me.id, 'interests')
  res.json({ user: await getMe(me.id) })
})

meRouter.post('/onboarding/complete', async (req, res) => {
  const me = currentUser(req)
  const user = await prisma.user.findUniqueOrThrow({ where: { id: me.id }, select: { onboardingStep: true } })
  if (user.onboardingStep === 'city' || user.onboardingStep === 'interests') {
    throw badRequest('Сначала выбери город и интересы')
  }

  await advanceOnboarding(me.id, 'tutorial')
  await awardXp(me.id, 'onboarding')
  res.json({ user: await getMe(me.id) })
})

meRouter.patch('/', async (req, res) => {
  const me = currentUser(req)
  const { bio } = z.object({ bio: z.string().trim().max(300, 'Максимум 300 символов') }).parse(req.body)
  await prisma.user.update({ where: { id: me.id }, data: { bio } })
  res.json({ user: await getMe(me.id) })
})

// JPEG до 200 КБ: клиент сам ужимает фото до 256px
meRouter.put('/avatar', express.raw({ type: 'image/jpeg', limit: '200kb' }), async (req, res) => {
  const me = currentUser(req)
  const data = req.body
  if (!Buffer.isBuffer(data) || data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) {
    throw badRequest('Нужна картинка в формате JPEG')
  }
  await prisma.user.update({ where: { id: me.id }, data: { avatar: new Uint8Array(data), avatarVersion: { increment: 1 } } })
  res.json({ user: await getMe(me.id) })
})

meRouter.delete('/avatar', async (req, res) => {
  const me = currentUser(req)
  await prisma.user.update({ where: { id: me.id }, data: { avatar: null, avatarVersion: { increment: 1 } } })
  res.json({ user: await getMe(me.id) })
})
