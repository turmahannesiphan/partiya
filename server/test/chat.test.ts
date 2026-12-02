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

type Ack = { ok: boolean; error?: string; message?: { id: number; body: string; clientId: string } }

function send(socket: Socket, conversationId: number, body: string, clientId = randomUUID()) {
  return socket.timeout(5000).emitWithAck('message:send', { conversationId, body, clientId }) as Promise<Ack>
}

async function setupDialog() {
  const alice = await registerUser(ctx.app, 'alice')
  const bob = await registerUser(ctx.app, 'bob')
  const res = await request(ctx.app)
    .post('/api/conversations/direct')
    .set('Cookie', alice.cookie)
    .send({ userId: bob.user.id })
    .expect(200)
  return { alice, bob, conversationId: res.body.conversationId as number }
}

async function open(cookie: string) {
  const s = await connectSocket(ctx.url, cookie)
  sockets.push(s)
  return s
}

describe('chat', () => {
  it('сообщение доходит собеседнику в реальном времени и сохраняется', async () => {
    const { alice, bob, conversationId } = await setupDialog()
    const a = await open(alice.cookie)
    const b = await open(bob.cookie)

    const incoming = waitFor<{ body: string; sender: { id: number } }>(b, 'message:new')
    const ack = await send(a, conversationId, 'Привет! Сыграем в Каркассон?')
    expect(ack.ok).toBe(true)

    const msg = await incoming
    expect(msg.body).toBe('Привет! Сыграем в Каркассон?')
    expect(msg.sender.id).toBe(alice.user.id)

    const history = await request(ctx.app).get(`/api/conversations/${conversationId}/messages`).set('Cookie', bob.cookie).expect(200)
    expect(history.body.messages).toHaveLength(1)
  })

  it('повторная отправка с тем же clientId не создаёт дубль', async () => {
    const { alice, conversationId } = await setupDialog()
    const a = await open(alice.cookie)
    const clientId = randomUUID()

    const first = await send(a, conversationId, 'один раз', clientId)
    const second = await send(a, conversationId, 'один раз', clientId)
    expect(second.message!.id).toBe(first.message!.id)

    const history = await request(ctx.app).get(`/api/conversations/${conversationId}/messages`).set('Cookie', alice.cookie)
    expect(history.body.messages).toHaveLength(1)
  })

  it('чужой не может ни писать, ни читать переписку', async () => {
    const { conversationId } = await setupDialog()
    const eve = await registerUser(ctx.app, 'eve')
    const e = await open(eve.cookie)

    const ack = await send(e, conversationId, 'я тут')
    expect(ack.ok).toBe(false)
    await request(ctx.app).get(`/api/conversations/${conversationId}/messages`).set('Cookie', eve.cookie).expect(404)
    await request(ctx.app).get(`/api/conversations/${conversationId}`).set('Cookie', eve.cookie).expect(404)
  })

  it('сокет без сессии не подключается', async () => {
    await expect(connectSocket(ctx.url, 'sid=fake')).rejects.toThrow()
  })

  it('сокет с чужого сайта не подключается даже с валидной cookie', async () => {
    const { cookie } = await registerUser(ctx.app, 'victim')
    await expect(connectSocket(ctx.url, cookie, 'https://evil.example')).rejects.toThrow()
  })

  it('изменяющий запрос с чужого Origin отклоняется', async () => {
    const { cookie } = await registerUser(ctx.app, 'csrf')
    await request(ctx.app).patch('/api/me').set('Cookie', cookie).set('Origin', 'https://evil.example').send({ bio: 'hacked' }).expect(403)
  })

  it('непрочитанные считаются и сбрасываются через conversation:read', async () => {
    const { alice, bob, conversationId } = await setupDialog()
    const a = await open(alice.cookie)
    const b = await open(bob.cookie)

    await send(a, conversationId, 'раз')
    const last = await send(a, conversationId, 'два')

    let list = await request(ctx.app).get('/api/conversations').set('Cookie', bob.cookie)
    expect(list.body.conversations[0].unread).toBe(2)

    const readEvent = waitFor<{ userId: number; messageId: number }>(a, 'conversation:read')
    const ack = await b.timeout(5000).emitWithAck('conversation:read', { conversationId, messageId: last.message!.id })
    expect(ack.ok).toBe(true)
    expect((await readEvent).userId).toBe(bob.user.id)

    list = await request(ctx.app).get('/api/conversations').set('Cookie', bob.cookie)
    expect(list.body.conversations[0].unread).toBe(0)
  })

  it('пагинация: before отдаёт старые, after — пропущенные', async () => {
    const { alice, conversationId } = await setupDialog()
    const a = await open(alice.cookie)
    const ids: number[] = []
    for (let i = 0; i < 7; i++) {
      const ack = await send(a, conversationId, `msg ${i}`)
      ids.push(ack.message!.id)
    }

    const page = await request(ctx.app).get(`/api/conversations/${conversationId}/messages?limit=3`).set('Cookie', alice.cookie)
    expect(page.body.messages.map((m: { body: string }) => m.body)).toEqual(['msg 4', 'msg 5', 'msg 6'])
    expect(page.body.hasMore).toBe(true)

    const older = await request(ctx.app)
      .get(`/api/conversations/${conversationId}/messages?limit=3&before=${ids[4]}`)
      .set('Cookie', alice.cookie)
    expect(older.body.messages.map((m: { body: string }) => m.body)).toEqual(['msg 1', 'msg 2', 'msg 3'])

    const missed = await request(ctx.app)
      .get(`/api/conversations/${conversationId}/messages?after=${ids[4]}`)
      .set('Cookie', alice.cookie)
    expect(missed.body.messages.map((m: { body: string }) => m.body)).toEqual(['msg 5', 'msg 6'])
  })

  it('вступивший в игру сразу получает сообщения её чата', async () => {
    const host = await registerUser(ctx.app, 'host')
    const player = await registerUser(ctx.app, 'player')
    const { prisma } = await import('../src/db')
    const city = await prisma.city.create({ data: { name: `Тестоград ${randomUUID()}`, lat: 0, lng: 0 } })
    for (const u of [host, player]) {
      await request(ctx.app).patch('/api/me/city').set('Cookie', u.cookie).send({ cityId: city.id }).expect(200)
    }

    const created = await request(ctx.app)
      .post('/api/games')
      .set('Cookie', host.cookie)
      .send({ title: 'Тестовая партия', startsAt: new Date(Date.now() + 86400000).toISOString(), maxPlayers: 2 })
      .expect(201)
    const gameId = created.body.game.id
    const conversationId = created.body.game.conversationId

    const h = await open(host.cookie)
    const p = await open(player.cookie)

    const joinedMsg = waitFor<{ kind: string }>(h, 'message:new')
    await request(ctx.app).post(`/api/games/${gameId}/join`).set('Cookie', player.cookie).expect(200)
    expect((await joinedMsg).kind).toBe('system')

    const incoming = waitFor<{ body: string }>(p, 'message:new')
    await send(h, conversationId, 'Жду в 19:00')
    expect((await incoming).body).toBe('Жду в 19:00')

    // мест было 2 — третий не влезет
    const extra = await registerUser(ctx.app, 'extra')
    await request(ctx.app).post(`/api/games/${gameId}/join`).set('Cookie', extra.cookie).expect(409)
  })
})

describe('личная блокировка', () => {
  it('заблокированный не может писать и не видит в поиске; разблокировка возвращает', async () => {
    const olga = await registerUser(ctx.app, 'olga')
    const pest = await registerUser(ctx.app, 'pest')
    const { conversationId } = (await request(ctx.app).post('/api/conversations/direct').set('Cookie', pest.cookie).send({ userId: olga.user.id })).body

    await request(ctx.app).post(`/api/users/${pest.user.id}/block`).set('Cookie', olga.cookie).expect(204)

    const s = await connectSocket(ctx.url, pest.cookie)
    sockets.push(s)
    const ack = (await s.timeout(3000).emitWithAck('message:send', { conversationId, body: 'ау', clientId: randomUUID() })) as { ok: boolean }
    expect(ack.ok).toBe(false)
    await request(ctx.app).post('/api/conversations/direct').set('Cookie', pest.cookie).send({ userId: olga.user.id }).expect(403)
    const found = await request(ctx.app).get('/api/users/search').query({ q: olga.user.username }).set('Cookie', pest.cookie)
    expect(found.body.users).toHaveLength(0)
    await request(ctx.app).get(`/api/users/${olga.user.username}`).set('Cookie', pest.cookie).expect(404)

    const conv = await request(ctx.app).get(`/api/conversations/${conversationId}`).set('Cookie', olga.cookie).expect(200)
    expect(conv.body.conversation.block).toBe('me')

    await request(ctx.app).delete(`/api/users/${pest.user.id}/block`).set('Cookie', olga.cookie).expect(204)
    const again = (await s.timeout(3000).emitWithAck('message:send', { conversationId, body: 'привет', clientId: randomUUID() })) as { ok: boolean }
    expect(again.ok).toBe(true)
  })
})
