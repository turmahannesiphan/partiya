import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { prisma } from '../src/db'
import { registerUser, startServer } from './helpers'

let ctx: Awaited<ReturnType<typeof startServer>>

beforeAll(async () => {
  ctx = await startServer()
})
afterAll(() => ctx.close())

describe('auth', () => {
  it('не регистрирует, если пароли не совпадают', async () => {
    const res = await request(ctx.app)
      .post('/api/auth/register')
      .send({ email: 'x@test.local', username: 'mismatch', password: 'secret123', passwordConfirm: 'secret124' })
      .expect(400)
    expect(res.body.fields.passwordConfirm).toBe('Пароли не совпадают')
  })

  it('требует нормальный пароль', async () => {
    const res = await request(ctx.app)
      .post('/api/auth/register')
      .send({ email: 'y@test.local', username: 'weakpass', password: '12345678', passwordConfirm: '12345678' })
      .expect(400)
    expect(res.body.fields.password).toBeDefined()
  })

  it('хранит пароль только в виде bcrypt-хеша, сессию — в виде sha256', async () => {
    const { user, cookie } = await registerUser(ctx.app)
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
    expect(row.passwordHash).not.toContain('secret123')
    expect(row.passwordHash).toMatch(/^\$2[aby]\$/)

    const token = decodeURIComponent(cookie.split('=')[1])
    const session = await prisma.session.findFirstOrThrow({ where: { userId: user.id } })
    expect(session.tokenHash).not.toBe(token)
    expect(session.tokenHash).toHaveLength(64)
  })

  it('httpOnly cookie и онбординг с шага выбора города', async () => {
    const res = await request(ctx.app)
      .post('/api/auth/register')
      .send({ email: 'fresh@test.local', username: 'fresh_user', password: 'secret123', passwordConfirm: 'secret123' })
      .expect(201)
    expect(res.headers['set-cookie'][0]).toMatch(/HttpOnly/i)
    expect(res.body.user.onboardingStep).toBe('city')
    expect(res.body.user.passwordHash).toBeUndefined()
  })

  it('не даёт занять ник повторно', async () => {
    const { user } = await registerUser(ctx.app)
    const res = await request(ctx.app)
      .post('/api/auth/register')
      .send({ email: 'other@test.local', username: user.username, password: 'secret123', passwordConfirm: 'secret123' })
      .expect(409)
    expect(res.body.fields.username).toBeDefined()
  })

  it('логин по нику и по email, одинаковая ошибка для неверных данных', async () => {
    const { user } = await registerUser(ctx.app)
    await request(ctx.app).post('/api/auth/login').send({ login: user.username, password: 'secret123' }).expect(200)
    await request(ctx.app).post('/api/auth/login').send({ login: `${user.username}@test.local`, password: 'secret123' }).expect(200)

    const wrongPass = await request(ctx.app).post('/api/auth/login').send({ login: user.username, password: 'nope12345' }).expect(401)
    const noUser = await request(ctx.app).post('/api/auth/login').send({ login: 'ghost_user', password: 'nope12345' }).expect(401)
    expect(wrongPass.body.error).toBe(noUser.body.error)
  })

  it('logout убивает сессию', async () => {
    const { cookie } = await registerUser(ctx.app)
    await request(ctx.app).get('/api/auth/me').set('Cookie', cookie).expect(200)
    await request(ctx.app).post('/api/auth/logout').set('Cookie', cookie).expect(204)
    await request(ctx.app).get('/api/auth/me').set('Cookie', cookie).expect(401)
  })
})
