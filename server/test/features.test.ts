import { randomUUID } from 'node:crypto'

import type { Socket } from 'socket.io-client'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { connectSocket, registerUser, startServer, waitFor } from './helpers'

let ctx: Awaited<ReturnType<typeof startServer>>
const sockets: Socket[] = []

beforeAll(async () => {
  ctx = await startServer()
})
afterEach(() => {
  sockets.splice(0).forEach((s) => s.disconnect())
})
afterAll(() => ctx.close())

async function withRole(role: 'admin' | 'moderator') {
  const u = await registerUser(ctx.app, role)
  const { prisma } = await import('../src/db')
  await prisma.user.update({ where: { id: u.user.id }, data: { role } })
  return u
}

async function groupChat() {
  const owner = await registerUser(ctx.app, 'owner')
  const guest = await registerUser(ctx.app, 'guest')
  const { group } = (await request(ctx.app).post('/api/groups').set('Cookie', owner.cookie).send({ name: 'Реакции' }).expect(201)).body
  await request(ctx.app).post(`/api/groups/${group.id}/join`).set('Cookie', guest.cookie).expect(200)
  const s1 = await connectSocket(ctx.url, owner.cookie)
  const s2 = await connectSocket(ctx.url, guest.cookie)
  sockets.push(s1, s2)
  return { owner, guest, group, s1, s2 }
}

const send = (s: Socket, conversationId: number, body: string, replyToId?: number) =>
  s.timeout(3000).emitWithAck('message:send', { conversationId, body, clientId: randomUUID(), replyToId }) as Promise<{
    ok: boolean
    message: { id: number; replyTo: { id: number; body: string } | null }
  }>

describe('ответы и реакции', () => {
  it('ответ ссылается на сообщение, реакция ставится и снимается у всех', async () => {
    const { group, s1, s2 } = await groupChat()
    const first = await send(s1, group.conversationId, 'Кто в субботу?')
    const reply = await send(s2, group.conversationId, 'Я!', first.message.id)
    expect(reply.message.replyTo).toMatchObject({ id: first.message.id, body: 'Кто в субботу?' })

    const seen = waitFor<{ messageId: number; reactions: { emoji: string; userIds: number[] }[] }>(s1, 'message:reactions')
    const ack = (await s2.timeout(3000).emitWithAck('message:react', { messageId: first.message.id, emoji: '🎲' })) as { ok: boolean }
    expect(ack.ok).toBe(true)
    expect((await seen).reactions).toEqual([{ emoji: '🎲', userIds: [expect.any(Number)] }])

    const off = (await s2.timeout(3000).emitWithAck('message:react', { messageId: first.message.id, emoji: '🎲' })) as { reactions: unknown[] }
    expect(off.reactions).toEqual([])
    const bad = (await s2.timeout(3000).emitWithAck('message:react', { messageId: first.message.id, emoji: '💩' })) as { ok: boolean }
    expect(bad.ok).toBe(false)
  })

  it('эмодзи считаются как один символ', async () => {
    const { group, s1 } = await groupChat()
    const ack = await send(s1, group.conversationId, '🎲'.repeat(1500))
    expect(ack.ok).toBe(true)
  })
})

describe('жалобы', () => {
  it('участник жалуется на сообщение, модератор видит и закрывает жалобу', async () => {
    const { group, s1, guest } = await groupChat()
    const msg = await send(s1, group.conversationId, 'спам')
    const outsider = await registerUser(ctx.app, 'outsider')
    await request(ctx.app).post('/api/reports').set('Cookie', outsider.cookie).send({ messageId: msg.message.id, reason: 'спам' }).expect(404)

    await request(ctx.app).post('/api/reports').set('Cookie', guest.cookie).send({ messageId: msg.message.id, reason: 'реклама' }).expect(201)
    await request(ctx.app).post('/api/reports').set('Cookie', guest.cookie).send({ messageId: msg.message.id, reason: 'реклама' }).expect(409)

    const mod = await withRole('moderator')
    const list = await request(ctx.app).get('/api/admin/reports').set('Cookie', mod.cookie).expect(200)
    const report = list.body.reports.find((r: { message: { id: number } | null }) => r.message?.id === msg.message.id)
    expect(report).toMatchObject({ reason: 'реклама', message: { body: 'спам', isDirect: false } })

    await request(ctx.app).post(`/api/admin/reports/${report.id}/resolve`).set('Cookie', mod.cookie).expect(204)
    const open = await request(ctx.app).get('/api/admin/reports').set('Cookie', mod.cookie)
    expect(open.body.reports.some((r: { id: number }) => r.id === report.id)).toBe(false)
  })

  it('жалоба на игрока; обычному пользователю список жалоб недоступен', async () => {
    const a = await registerUser(ctx.app, 'a')
    const b = await registerUser(ctx.app, 'b')
    await request(ctx.app).post('/api/reports').set('Cookie', a.cookie).send({ userId: b.user.id, reason: 'грубит' }).expect(201)
    await request(ctx.app).post('/api/reports').set('Cookie', a.cookie).send({ userId: a.user.id, reason: 'сам себя' }).expect(400)
    await request(ctx.app).get('/api/admin/reports').set('Cookie', a.cookie).expect(404)
  })
})

describe('площадки', () => {
  it('модератор добавляет площадку, она появляется у игроков города и в игре', async () => {
    const mod = await withRole('moderator')
    const player = await registerUser(ctx.app, 'player')
    const { prisma } = await import('../src/db')
    const city = await prisma.city.create({ data: { name: `Площадкоград ${randomUUID()}`, lat: 43, lng: 76 } })
    await request(ctx.app).patch('/api/me/city').set('Cookie', player.cookie).send({ cityId: city.id }).expect(200)

    await request(ctx.app).post('/api/admin/locations').set('Cookie', player.cookie).send({}).expect(404)
    const bad = await request(ctx.app).post('/api/admin/locations').set('Cookie', mod.cookie).send({ name: 'X', kind: 'club', lat: 1, lng: 1, cityId: city.id })
    expect(bad.status).toBe(400)

    const { location } = (
      await request(ctx.app)
        .post('/api/admin/locations')
        .set('Cookie', mod.cookie)
        .send({ name: 'Фишка', address: 'Абая 52', kind: 'anticafe', lat: 43.24, lng: 76.9, recommended: true, cityId: city.id })
        .expect(201)
    ).body
    const visible = await request(ctx.app).get('/api/locations').set('Cookie', player.cookie)
    expect(visible.body.locations.map((l: { id: number }) => l.id)).toContain(location.id)

    const { game } = (
      await request(ctx.app)
        .post('/api/games')
        .set('Cookie', player.cookie)
        .send({ title: 'В Фишке', startsAt: new Date(Date.now() + 86400000).toISOString(), maxPlayers: 4, locationId: location.id })
        .expect(201)
    ).body
    expect(game.location.name).toBe('Фишка')

    await request(ctx.app).put(`/api/admin/locations/${location.id}`).set('Cookie', mod.cookie).send({ ...location, name: 'Фишка 2', cityId: city.id, description: '' }).expect(200)
    await request(ctx.app).delete(`/api/admin/locations/${location.id}`).set('Cookie', mod.cookie).expect(204)
    const after = await request(ctx.app).get(`/api/games/${game.id}`).set('Cookie', player.cookie).expect(200)
    expect(after.body.game.location).toBeNull()
  })
})

describe('фото профиля', () => {
  it('загружается JPEG, отдаётся другим, удаляется; не-JPEG отклоняется', async () => {
    const u = await registerUser(ctx.app, 'photo')
    const other = await registerUser(ctx.app, 'viewer')
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])

    const empty = await request(ctx.app).get(`/api/users/${u.user.id}/avatar`).set('Cookie', other.cookie).expect(200)
    expect(empty.headers['content-type']).toContain('image/png')

    await request(ctx.app).put('/api/me/avatar').set('Cookie', u.cookie).set('Content-Type', 'image/jpeg').send(Buffer.from('not an image')).expect(400)
    const up = await request(ctx.app).put('/api/me/avatar').set('Cookie', u.cookie).set('Content-Type', 'image/jpeg').send(jpeg).expect(200)
    expect(up.body.user.avatarVersion).toBe(1)

    const got = await request(ctx.app).get(`/api/users/${u.user.id}/avatar`).set('Cookie', other.cookie).expect(200)
    expect(got.headers['content-type']).toContain('image/jpeg')
    expect(Buffer.compare(got.body, jpeg)).toBe(0)

    await request(ctx.app).delete('/api/me/avatar').set('Cookie', u.cookie).expect(200)
    const gone = await request(ctx.app).get(`/api/users/${u.user.id}/avatar`).set('Cookie', other.cookie)
    expect(gone.headers['content-type']).toContain('image/png')
  })
})

describe('приглашения', () => {
  it('по ссылке видно группу без вступления', async () => {
    const owner = await registerUser(ctx.app, 'inviter')
    const friend = await registerUser(ctx.app, 'friend')
    const { group } = (await request(ctx.app).post('/api/groups').set('Cookie', owner.cookie).send({ name: 'Позвали друга' }).expect(201)).body
    const res = await request(ctx.app).get(`/api/groups/${group.id}`).set('Cookie', friend.cookie).expect(200)
    expect(res.body.group).toMatchObject({ name: 'Позвали друга', joined: false })
  })
})
