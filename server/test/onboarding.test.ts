import { randomUUID } from 'node:crypto'

import request from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'

import { prisma } from '../src/db'
import { registerUser, startServer } from './helpers'

let ctx: Awaited<ReturnType<typeof startServer>>
let city: { id: number }
let interest: { id: number }

beforeAll(async () => {
  ctx = await startServer()
  city = await prisma.city.create({ data: { name: `Онбордград ${randomUUID()}`, lat: 0, lng: 0 } })
  const slug = `onb-${randomUUID()}`
  interest = await prisma.interest.create({ data: { slug, name: slug } })
})
afterAll(() => ctx.close())

it('онбординг идёт по шагам: город → интересы → завершение, шаг не перепрыгнуть', async () => {
  const { cookie } = await registerUser(ctx.app, 'onb')
  const me = () => request(ctx.app).get('/api/auth/me').set('Cookie', cookie)

  await request(ctx.app).post('/api/me/onboarding/complete').set('Cookie', cookie).expect(400)

  await request(ctx.app).patch('/api/me/city').set('Cookie', cookie).send({ cityId: city.id }).expect(200)
  expect((await me()).body.user.onboardingStep).toBe('interests')
  await request(ctx.app).post('/api/me/onboarding/complete').set('Cookie', cookie).expect(400)

  await request(ctx.app).put('/api/me/interests').set('Cookie', cookie).send({ interestIds: [] }).expect(400)
  await request(ctx.app).put('/api/me/interests').set('Cookie', cookie).send({ interestIds: [interest.id] }).expect(200)
  expect((await me()).body.user.onboardingStep).toBe('tutorial')

  const xpBefore = (await me()).body.user.level.xp
  const done = await request(ctx.app).post('/api/me/onboarding/complete').set('Cookie', cookie).expect(200)
  expect(done.body.user.onboardingStep).toBe('done')
  expect(done.body.user.level.xp - xpBefore).toBe(10)

  // смена города потом не возвращает в онбординг
  await request(ctx.app).patch('/api/me/city').set('Cookie', cookie).send({ cityId: city.id }).expect(200)
  expect((await me()).body.user.onboardingStep).toBe('done')
})

it('несуществующий город и интерес не сохраняются', async () => {
  const { cookie } = await registerUser(ctx.app, 'onb_bad')
  await request(ctx.app).patch('/api/me/city').set('Cookie', cookie).send({ cityId: 999999 }).expect(400)
  await request(ctx.app).patch('/api/me/city').set('Cookie', cookie).send({ cityId: city.id }).expect(200)
  await request(ctx.app).put('/api/me/interests').set('Cookie', cookie).send({ interestIds: [999999] }).expect(400)
})
