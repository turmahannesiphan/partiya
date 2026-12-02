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

async function open(cookie: string) {
  const s = await connectSocket(ctx.url, cookie)
  sockets.push(s)
  return s
}

async function dialog() {
  const alice = await registerUser(ctx.app, 'alice')
  const bob = await registerUser(ctx.app, 'bob')
  await request(ctx.app).post('/api/conversations/direct').set('Cookie', alice.cookie).send({ userId: bob.user.id }).expect(200)
  return { alice, bob }
}

type Presence = { userId: number; online: boolean }

describe('presence', () => {
  it('собеседник узнаёт, что пользователь ушёл из сети', async () => {
    const { alice, bob } = await dialog()
    const b = await open(bob.cookie)
    const a = await open(alice.cookie)

    const offline = new Promise<Presence>((resolve) => {
      b.on('presence', (e: Presence) => {
        if (e.userId === alice.user.id && !e.online) resolve(e)
      })
    })
    a.disconnect()
    expect(await offline).toMatchObject({ userId: alice.user.id, online: false })
  })

  it('пока открыта вторая вкладка, пользователь остаётся в сети', async () => {
    const { alice, bob } = await dialog()
    const b = await open(bob.cookie)
    const a1 = await open(alice.cookie)
    await open(alice.cookie)

    const events: Presence[] = []
    b.on('presence', (e: Presence) => events.push(e))
    a1.disconnect()
    await new Promise((r) => setTimeout(r, 300))
    expect(events.filter((e) => e.userId === alice.user.id && !e.online)).toHaveLength(0)

    const res = (await b.timeout(3000).emitWithAck('presence:get', [alice.user.id])) as { online: number[] }
    expect(res.online).toEqual([alice.user.id])
  })

  it('presence:get не выдаёт онлайн тех, с кем нет общего чата', async () => {
    const stranger = await registerUser(ctx.app, 'stranger')
    const spy = await registerUser(ctx.app, 'spy')
    await open(stranger.cookie)
    const s = await open(spy.cookie)

    const res = (await s.timeout(3000).emitWithAck('presence:get', [stranger.user.id])) as { ok: boolean; online: number[] }
    expect(res.ok).toBe(true)
    expect(res.online).toEqual([])
  })

  it('новый собеседник видит, что пользователь вошёл в сеть', async () => {
    const { alice, bob } = await dialog()
    const b = await open(bob.cookie)
    const online = waitFor<Presence>(b, 'presence')
    await open(alice.cookie)
    expect(await online).toMatchObject({ userId: alice.user.id, online: true })
  })
})
