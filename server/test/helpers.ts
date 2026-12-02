import type { AddressInfo } from 'node:net'

import { io as ioClient, type Socket } from 'socket.io-client'
import request from 'supertest'

import { createApp } from '../src/app'

export function startServer() {
  const { app, server, io } = createApp()
  return new Promise<{ app: typeof app; url: string; close: () => Promise<void> }>((resolve) => {
    server.listen(0, () => {
      const { port } = server.address() as AddressInfo
      resolve({
        app,
        url: `http://localhost:${port}`,
        close: () => new Promise((r) => io.close(() => r())),
      })
    })
  })
}

let counter = 0

export async function registerUser(app: Parameters<typeof request>[0], prefix = 'user') {
  counter++
  const username = `${prefix}_${Date.now() % 100000}_${counter}`
  const res = await request(app)
    .post('/api/auth/register')
    .send({ email: `${username}@test.local`, username, password: 'secret123', passwordConfirm: 'secret123' })
    .expect(201)
  const cookie = (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0]
  return { user: res.body.user as { id: number; username: string }, cookie }
}

export function connectSocket(url: string, cookie: string, origin = 'http://localhost:5173') {
  return new Promise<Socket>((resolve, reject) => {
    const socket = ioClient(url, {
      transports: ['websocket'],
      extraHeaders: { cookie, origin },
      reconnection: false,
    })
    socket.once('ready', () => resolve(socket))
    socket.once('connect_error', reject)
  })
}

export function waitFor<T>(socket: Socket, event: string) {
  return new Promise<T>((resolve) => socket.once(event, resolve))
}
