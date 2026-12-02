import { randomUUID } from 'node:crypto'

import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createApp } from '../src/app'
import { registerUser, startServer } from './helpers'

let ctx: Awaited<ReturnType<typeof startServer>>

beforeAll(async () => {
  ctx = await startServer()
})
afterAll(() => ctx.close())

async function withCity(...users: { cookie: string }[]) {
  const { prisma } = await import('../src/db')
  const city = await prisma.city.create({ data: { name: `Тестоград ${randomUUID()}`, lat: 0, lng: 0 } })
  for (const u of users) {
    await request(ctx.app).patch('/api/me/city').set('Cookie', u.cookie).send({ cityId: city.id }).expect(200)
  }
  return city
}

const xpOf = async (cookie: string) =>
  (await request(ctx.app).get('/api/auth/me').set('Cookie', cookie).expect(200)).body.user.level.xp as number

describe('группы', () => {
  it('двойной клик «Вступить» не роняет сервер: один 200, остальные 409', async () => {
    const owner = await registerUser(ctx.app, 'owner')
    const fan = await registerUser(ctx.app, 'fan')
    const created = await request(ctx.app).post('/api/groups').set('Cookie', owner.cookie).send({ name: 'Гонщики' }).expect(201)

    const statuses = await Promise.all(
      [1, 2, 3].map(() => request(ctx.app).post(`/api/groups/${created.body.group.id}/join`).set('Cookie', fan.cookie)),
    ).then((rs) => rs.map((r) => r.status).sort())
    expect(statuses).toEqual([200, 409, 409])
  })

  it('выход из группы: участник пропадает, повторный выход — 400, владельцу выйти нельзя', async () => {
    const owner = await registerUser(ctx.app, 'owner')
    const fan = await registerUser(ctx.app, 'fan')
    const { group } = (await request(ctx.app).post('/api/groups').set('Cookie', owner.cookie).send({ name: 'Проходной двор' }).expect(201)).body
    await request(ctx.app).post(`/api/groups/${group.id}/join`).set('Cookie', fan.cookie).expect(200)

    const left = await request(ctx.app).post(`/api/groups/${group.id}/leave`).set('Cookie', fan.cookie).expect(200)
    expect(left.body.group).toMatchObject({ joined: false, membersCount: 1 })
    await request(ctx.app).post(`/api/groups/${group.id}/leave`).set('Cookie', fan.cookie).expect(400)
    await request(ctx.app).post(`/api/groups/${group.id}/leave`).set('Cookie', owner.cookie).expect(400)

    const messages = await request(ctx.app).get(`/api/conversations/${group.conversationId}/messages`).set('Cookie', owner.cookie).expect(200)
    expect(messages.body.messages.at(-1)).toMatchObject({ kind: 'system', body: `${fan.user.username} покидает группу` })
  })

  it('поиск по кириллице не зависит от регистра и ё', async () => {
    const owner = await registerUser(ctx.app, 'owner')
    const tag = randomUUID().slice(0, 6)
    await request(ctx.app).post('/api/groups').set('Cookie', owner.cookie).send({ name: `Ёлочные Настольщики ${tag}` }).expect(201)

    for (const q of [`настольщики ${tag}`, `НАСТОЛЬЩИКИ ${tag}`, 'елочные']) {
      const res = await request(ctx.app).get('/api/groups').query({ q }).set('Cookie', owner.cookie).expect(200)
      expect(res.body.groups.map((g: { name: string }) => g.name)).toContain(`Ёлочные Настольщики ${tag}`)
    }
  })

  it('создатель удаляет свою группу, участник — нет', async () => {
    const owner = await registerUser(ctx.app, 'owner')
    const member = await registerUser(ctx.app, 'member')
    const { group } = (await request(ctx.app).post('/api/groups').set('Cookie', owner.cookie).send({ name: 'На удаление' }).expect(201)).body
    await request(ctx.app).post(`/api/groups/${group.id}/join`).set('Cookie', member.cookie).expect(200)
    await request(ctx.app).delete(`/api/groups/${group.id}`).set('Cookie', member.cookie).expect(403)
    await request(ctx.app).delete(`/api/groups/${group.id}`).set('Cookie', owner.cookie).expect(204)
    await request(ctx.app).get(`/api/conversations/${group.conversationId}`).set('Cookie', member.cookie).expect(404)
  })

  it('% и _ в поиске ищутся как обычные символы', async () => {
    const u = await registerUser(ctx.app, 'like')
    await request(ctx.app).post('/api/groups').set('Cookie', u.cookie).send({ name: 'Обычная группа' }).expect(201)
    const groups = await request(ctx.app).get('/api/groups').query({ q: '%' }).set('Cookie', u.cookie).expect(200)
    expect(groups.body.groups).toHaveLength(0)
    const users = await request(ctx.app).get('/api/users/search').query({ q: '%%' }).set('Cookie', u.cookie).expect(200)
    expect(users.body.users).toHaveLength(0)
  })
})

describe('опыт', () => {
  it('за создание групп опыт начисляется не больше 3 раз в сутки', async () => {
    const u = await registerUser(ctx.app, 'farmer')
    const before = await xpOf(u.cookie)
    for (let i = 0; i < 5; i++) {
      await request(ctx.app).post('/api/groups').set('Cookie', u.cookie).send({ name: `Ферма ${i}` }).expect(201)
    }
    expect((await xpOf(u.cookie)) - before).toBe(3 * 25)
  })
})

describe('игры', () => {
  it('одновременные вступления не переполняют игру', async () => {
    const host = await registerUser(ctx.app, 'host')
    const players = await Promise.all([1, 2, 3, 4].map(() => registerUser(ctx.app, 'p')))
    await withCity(host, ...players)
    const created = await request(ctx.app)
      .post('/api/games')
      .set('Cookie', host.cookie)
      .send({ title: 'Последнее место', startsAt: new Date(Date.now() + 86400000).toISOString(), maxPlayers: 2 })
      .expect(201)

    const statuses = await Promise.all(
      players.map((p) => request(ctx.app).post(`/api/games/${created.body.game.id}/join`).set('Cookie', p.cookie)),
    ).then((rs) => rs.map((r) => r.status))
    expect(statuses.filter((s) => s === 200)).toHaveLength(1)
    expect(statuses.filter((s) => s === 409)).toHaveLength(3)

    const game = await request(ctx.app).get(`/api/games/${created.body.game.id}`).set('Cookie', host.cookie).expect(200)
    expect(game.body.game.playersCount).toBe(2)
  })

  it('организатор меняет и отменяет свою игру, чужой — нет', async () => {
    const host = await registerUser(ctx.app, 'host')
    const other = await registerUser(ctx.app, 'other')
    await withCity(host, other)
    const startsAt = new Date(Date.now() + 86400000).toISOString()
    const { game } = (
      await request(ctx.app).post('/api/games').set('Cookie', host.cookie).send({ title: 'Ваншот', place: 'Абая 52', startsAt, maxPlayers: 4 }).expect(201)
    ).body
    expect(game.place).toBe('Абая 52')
    await request(ctx.app).post(`/api/games/${game.id}/join`).set('Cookie', other.cookie).expect(200)

    const edit = { title: 'Ваншот 2', place: 'Сатпаева 10', startsAt, maxPlayers: 5 }
    await request(ctx.app).put(`/api/games/${game.id}`).set('Cookie', other.cookie).send(edit).expect(403)
    const res = await request(ctx.app).put(`/api/games/${game.id}`).set('Cookie', host.cookie).send({ ...edit, maxPlayers: 1 }).expect(400)
    expect(res.body.fields.maxPlayers).toBeTruthy()
    const updated = await request(ctx.app).put(`/api/games/${game.id}`).set('Cookie', host.cookie).send(edit).expect(200)
    expect(updated.body.game).toMatchObject({ title: 'Ваншот 2', place: 'Сатпаева 10', maxPlayers: 5 })

    await request(ctx.app).delete(`/api/games/${game.id}`).set('Cookie', other.cookie).expect(403)
    await request(ctx.app).delete(`/api/games/${game.id}`).set('Cookie', host.cookie).expect(204)
    await request(ctx.app).get(`/api/games/${game.id}`).set('Cookie', host.cookie).expect(404)
  })
})

describe('игры на карте', () => {
  it('своё место с точкой попадает на карту, без адреса — нет; точка сбрасывается при выборе площадки', async () => {
    const host = await registerUser(ctx.app, 'host')
    const city = await withCity(host)
    const startsAt = new Date(Date.now() + 86400000).toISOString()
    const send = (body: object) => request(ctx.app).post('/api/games').set('Cookie', host.cookie).send({ title: 'На карте', startsAt, maxPlayers: 4, ...body })

    const withPoint = (await send({ place: 'PlatformA, пр. Абылай хана, 125', placeLat: 43.2469, placeLng: 76.9417 }).expect(201)).body.game
    expect(withPoint.point).toEqual({ lat: 43.2469, lng: 76.9417 })

    const noPlace = (await send({ placeLat: 43.2, placeLng: 76.9 }).expect(201)).body.game
    expect(noPlace.point).toBeNull()

    const { prisma } = await import('../src/db')
    const club = await prisma.location.create({
      data: { name: 'Клуб', address: 'Абая 1', kind: 'club', lat: 10, lng: 20, cityId: city.id },
    })
    const moved = await request(ctx.app)
      .put(`/api/games/${withPoint.id}`)
      .set('Cookie', host.cookie)
      .send({ title: 'На карте', startsAt, maxPlayers: 4, locationId: club.id, placeLat: 1, placeLng: 2 })
      .expect(200)
    expect(moved.body.game.point).toEqual({ lat: 10, lng: 20 })
    expect(moved.body.game.place).toBe('')
  })
})

describe('rate limit', () => {
  it('по умолчанию X-Forwarded-For не доверяем — подделка заголовка не обходит лимит', async () => {
    const { app } = createApp()
    expect(app.get('trust proxy')).toBe(0)
  })
})
