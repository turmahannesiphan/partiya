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

async function withRole(role: 'admin' | 'moderator', prefix: string = role) {
  const u = await registerUser(ctx.app, prefix)
  const { prisma } = await import('../src/db')
  await prisma.user.update({ where: { id: u.user.id }, data: { role } })
  return u
}

async function groupWithMessage() {
  const owner = await registerUser(ctx.app, 'owner')
  const { group } = (await request(ctx.app).post('/api/groups').set('Cookie', owner.cookie).send({ name: 'Под модерацией' }).expect(201)).body
  const s = await connectSocket(ctx.url, owner.cookie)
  sockets.push(s)
  const ack = (await s.timeout(3000).emitWithAck('message:send', {
    conversationId: group.conversationId,
    body: 'спам спам спам',
    clientId: randomUUID(),
  })) as { message: { id: number } }
  return { owner, group, socket: s, messageId: ack.message.id }
}

describe('уровни персонала', () => {
  it('у админа уровень бесконечный (null), у модератора 999', async () => {
    const admin = await withRole('admin')
    const mod = await withRole('moderator')
    const a = (await request(ctx.app).get('/api/auth/me').set('Cookie', admin.cookie)).body.user
    const m = (await request(ctx.app).get('/api/auth/me').set('Cookie', mod.cookie)).body.user
    expect(a).toMatchObject({ role: 'admin', level: { level: null, title: 'Администратор' } })
    expect(m).toMatchObject({ role: 'moderator', level: { level: 999, title: 'Модератор' } })
  })
})

describe('модерация', () => {
  it('обычному пользователю админка не видна (404)', async () => {
    const u = await registerUser(ctx.app, 'plain')
    await request(ctx.app).get('/api/admin/users').set('Cookie', u.cookie).expect(404)
  })

  it('модератор читает чат группы без вступления, но не может в него писать', async () => {
    const { group } = await groupWithMessage()
    const mod = await withRole('moderator')
    const conv = await request(ctx.app).get(`/api/conversations/${group.conversationId}`).set('Cookie', mod.cookie).expect(200)
    expect(conv.body.conversation.isMember).toBe(false)
    const msgs = await request(ctx.app).get(`/api/conversations/${group.conversationId}/messages`).set('Cookie', mod.cookie).expect(200)
    expect(msgs.body.messages.length).toBeGreaterThan(0)

    const s = await connectSocket(ctx.url, mod.cookie)
    sockets.push(s)
    const ack = (await s.timeout(3000).emitWithAck('message:send', {
      conversationId: group.conversationId,
      body: 'я модератор',
      clientId: randomUUID(),
    })) as { ok: boolean }
    expect(ack.ok).toBe(false)
  })

  it('личную переписку модерация не видит и не удаляет', async () => {
    const a = await registerUser(ctx.app, 'a')
    const b = await registerUser(ctx.app, 'b')
    const { conversationId } = (await request(ctx.app).post('/api/conversations/direct').set('Cookie', a.cookie).send({ userId: b.user.id })).body
    const admin = await withRole('admin')
    await request(ctx.app).get(`/api/conversations/${conversationId}/messages`).set('Cookie', admin.cookie).expect(404)
  })

  it('модератор удаляет сообщение: участники получают событие, текст стёрт', async () => {
    const { group, socket, messageId } = await groupWithMessage()
    const mod = await withRole('moderator')

    const deleted = waitFor<{ messageId: number }>(socket, 'message:deleted')
    await request(ctx.app).delete(`/api/admin/messages/${messageId}`).set('Cookie', mod.cookie).expect(204)
    expect((await deleted).messageId).toBe(messageId)

    const msgs = await request(ctx.app).get(`/api/conversations/${group.conversationId}/messages`).set('Cookie', mod.cookie)
    const msg = msgs.body.messages.find((m: { id: number }) => m.id === messageId)
    expect(msg).toMatchObject({ deleted: true, body: '' })
  })

  it('модератор удаляет группу: чат исчезает у участников', async () => {
    const { owner, group, socket } = await groupWithMessage()
    const mod = await withRole('moderator')

    const removed = waitFor<{ conversationId: number }>(socket, 'conversation:removed')
    await request(ctx.app).delete(`/api/admin/groups/${group.id}`).set('Cookie', mod.cookie).expect(204)
    expect((await removed).conversationId).toBe(group.conversationId)
    await request(ctx.app).get(`/api/conversations/${group.conversationId}`).set('Cookie', owner.cookie).expect(404)
  })

  it('модератор не может блокировать, назначать роли и смотреть почты пользователей — это только админ', async () => {
    const mod = await withRole('moderator')
    const u = await registerUser(ctx.app, 'victim')
    await request(ctx.app).get('/api/admin/users').set('Cookie', mod.cookie).expect(404)
    await request(ctx.app).post(`/api/admin/users/${u.user.id}/block`).set('Cookie', mod.cookie).expect(404)
    await request(ctx.app).patch(`/api/admin/users/${u.user.id}/role`).set('Cookie', mod.cookie).send({ role: 'moderator' }).expect(404)
  })
})

describe('админ', () => {
  it('блокировка выкидывает из сокета, запрещает вход и прячет из поиска; разблокировка возвращает', async () => {
    const admin = await withRole('admin')
    const u = await registerUser(ctx.app, 'banned')
    const s = await connectSocket(ctx.url, u.cookie)
    sockets.push(s)

    const kicked = waitFor(s, 'disconnect')
    await request(ctx.app).post(`/api/admin/users/${u.user.id}/block`).set('Cookie', admin.cookie).expect(200)
    await kicked
    await request(ctx.app).get('/api/auth/me').set('Cookie', u.cookie).expect(401)
    const login = await request(ctx.app).post('/api/auth/login').send({ login: u.user.username, password: 'secret123' })
    expect(login.status).toBe(403)
    const found = await request(ctx.app).get('/api/users/search').query({ q: u.user.username }).set('Cookie', admin.cookie)
    expect(found.body.users).toHaveLength(0)

    await request(ctx.app).post(`/api/admin/users/${u.user.id}/unblock`).set('Cookie', admin.cookie).expect(200)
    await request(ctx.app).post('/api/auth/login').send({ login: u.user.username, password: 'secret123' }).expect(200)
  })

  it('поиск пользователей: _ в запросе — обычный символ, а не шаблон', async () => {
    const admin = await withRole('admin', 'adm_s')
    // ники получатся вида zq_12345_1 и zqx_12345_2 — LIKE 'zq_' без экранирования нашёл бы оба
    await registerUser(ctx.app, 'zq')
    await registerUser(ctx.app, 'zqx')
    const res = await request(ctx.app).get('/api/admin/users').query({ q: 'zq_' }).set('Cookie', admin.cookie).expect(200)
    const names = res.body.users.map((u: { username: string }) => u.username)
    expect(names.length).toBeGreaterThan(0)
    expect(names.every((n: string) => n.startsWith('zq_'))).toBe(true)
  })

  it('назначает модератора; админа заблокировать нельзя', async () => {
    const admin = await withRole('admin')
    const other = await withRole('admin', 'admin2')
    const u = await registerUser(ctx.app, 'future_mod')

    const res = await request(ctx.app).patch(`/api/admin/users/${u.user.id}/role`).set('Cookie', admin.cookie).send({ role: 'moderator' }).expect(200)
    expect(res.body.user).toMatchObject({ role: 'moderator', level: { level: 999 } })
    await request(ctx.app).get('/api/admin/games').set('Cookie', u.cookie).expect(200)

    await request(ctx.app).post(`/api/admin/users/${other.user.id}/block`).set('Cookie', admin.cookie).expect(400)
    await request(ctx.app).patch(`/api/admin/users/${u.user.id}/role`).set('Cookie', admin.cookie).send({ role: 'admin' }).expect(400)
  })
})
