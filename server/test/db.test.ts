import { randomUUID } from 'node:crypto'

import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { prisma } from '../src/db'
import { deleteExpiredSessions } from '../src/lib/session'
import { registerUser, startServer } from './helpers'

// Проверки того, что живёт в самой базе (миграция sql_features), а не в коде сервера

let ctx: Awaited<ReturnType<typeof startServer>>
let city: { id: number }

beforeAll(async () => {
  ctx = await startServer()
  city = await prisma.city.create({ data: { name: `Базоград ${randomUUID()}`, lat: 43, lng: 76 } })
})
afterAll(() => ctx.close())

async function newGame(cookie: string, maxPlayers = 4) {
  await request(ctx.app).patch('/api/me/city').set('Cookie', cookie).send({ cityId: city.id }).expect(200)
  const res = await request(ctx.app)
    .post('/api/games')
    .set('Cookie', cookie)
    .send({ title: 'Каркассон', startsAt: new Date(Date.now() + 86_400_000).toISOString(), maxPlayers })
    .expect(201)
  return res.body.game as { id: number; conversationId: number }
}

describe('CHECK-ограничения', () => {
  it('база не даёт записать то, что не пропустил бы сервер', async () => {
    const { user, cookie } = await registerUser(ctx.app, 'chk')
    const game = await newGame(cookie)

    await expect(prisma.game.update({ where: { id: game.id }, data: { maxPlayers: 100 } })).rejects.toThrow(/Game_maxPlayers_check/)
    await expect(prisma.user.update({ where: { id: user.id }, data: { username: 'Капс И Пробелы' } })).rejects.toThrow(/User_username_check/)
    await expect(prisma.user.update({ where: { id: user.id }, data: { xp: -5 } })).rejects.toThrow(/User_xp_check/)
    await expect(prisma.user.update({ where: { id: user.id }, data: { role: 'superadmin' } })).rejects.toThrow(/User_role_check/)
    await expect(prisma.userBlock.create({ data: { blockerId: user.id, blockedId: user.id } })).rejects.toThrow(/UserBlock_not_self_check/)
  })
})

it('триггер: новое сообщение обновляет lastMessageAt чата', async () => {
  const { cookie } = await registerUser(ctx.app, 'trg')
  const game = await newGame(cookie)
  const message = await prisma.message.create({
    data: { conversationId: game.conversationId, body: 'проверка', kind: 'system', createdAt: new Date(Date.now() + 60_000) },
  })
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: game.conversationId } })
  expect(conv.lastMessageAt.getTime()).toBe(message.createdAt.getTime())
})

it('представление GameSeats считает записавшихся и свободные места', async () => {
  const host = await registerUser(ctx.app, 'seat')
  const guest = await registerUser(ctx.app, 'seat')
  const game = await newGame(host.cookie, 5)
  await request(ctx.app).patch('/api/me/city').set('Cookie', guest.cookie).send({ cityId: city.id }).expect(200)
  await request(ctx.app).post(`/api/games/${game.id}/join`).set('Cookie', guest.cookie).expect(200)

  const [row] = await prisma.$queryRaw<{ players: number; freeSeats: number }[]>`
    SELECT "players", "freeSeats" FROM "GameSeats" WHERE "gameId" = ${game.id}
  `
  expect(row).toEqual({ players: 2, freeSeats: 3 })
})

it('PlayerRating: RANK по опыту внутри города, при равном опыте место общее', async () => {
  const ratingCity = await prisma.city.create({ data: { name: `Рейтингград ${randomUUID()}`, lat: 0, lng: 0 } })
  const users = []
  for (const xp of [100, 300, 100]) {
    const { user } = await registerUser(ctx.app, 'rank')
    await prisma.user.update({ where: { id: user.id }, data: { xp, cityId: ratingCity.id } })
    users.push(user.id)
  }
  const rows = await prisma.$queryRaw<{ userId: number; cityRank: bigint }[]>`
    SELECT "userId", "cityRank" FROM "PlayerRating" WHERE "city" = ${ratingCity.name} ORDER BY "cityRank", "userId"
  `
  expect(rows.map((r) => [r.userId, Number(r.cityRank)])).toEqual([
    [users[1], 1],
    [users[0], 2],
    [users[2], 2],
  ])
})

it('reply_chain: рекурсивно поднимается по цепочке ответов', async () => {
  const { user, cookie } = await registerUser(ctx.app, 'reply')
  const game = await newGame(cookie)
  const base = { conversationId: game.conversationId, senderId: user.id }
  const first = await prisma.message.create({ data: { ...base, body: 'Во что играем?' } })
  const second = await prisma.message.create({ data: { ...base, body: 'Каркассон', replyToId: first.id } })
  const third = await prisma.message.create({ data: { ...base, body: 'Беру дополнение', replyToId: second.id } })

  const chain = await prisma.$queryRaw<{ depth: number; body: string }[]>`SELECT "depth", "body" FROM reply_chain(${third.id}::int)`
  expect(chain).toEqual([
    { depth: 0, body: 'Беру дополнение' },
    { depth: 1, body: 'Каркассон' },
    { depth: 2, body: 'Во что играем?' },
  ])
})

it('процедура delete_expired_sessions удаляет только просроченные сессии', async () => {
  const { user } = await registerUser(ctx.app, 'sess')
  await prisma.session.create({ data: { userId: user.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() - 1000) } })
  await deleteExpiredSessions()
  const left = await prisma.session.findMany({ where: { userId: user.id } })
  expect(left).toHaveLength(1)
  expect(left[0].expiresAt.getTime()).toBeGreaterThan(Date.now())
})
