import type { IncomingMessage, Server as HttpServer } from 'node:http'

import { parse as parseCookie } from 'cookie'
import { Server, type Socket } from 'socket.io'
import { z, ZodError } from 'zod'

import { config, isAllowedOrigin } from '../config'
import { prisma } from '../db'
import { HttpError } from '../lib/errors'
import { findSession, SESSION_COOKIE } from '../lib/session'
import { markRead, MAX_MESSAGE_LENGTH, sendMessage, toggleReaction } from '../services/chat'
import { createKeyedLimiter, createRateLimiter } from './rateLimit'
import { convRoom, sessionRoom, setIO, userRoom } from './realtime'

type SocketData = { userId: number; username: string; sessionId: number }
type AppSocket = Socket<any, any, any, SocketData>
type Ack = (res: { ok: true; [key: string]: unknown } | { ok: false; error: string }) => void

const sendSchema = z.object({
  conversationId: z.number().int().positive(),
  body: z.string().min(1).max(MAX_MESSAGE_LENGTH * 2),
  clientId: z.string().uuid(),
  replyToId: z.number().int().positive().nullish(),
})
const reactSchema = z.object({ messageId: z.number().int().positive(), emoji: z.string().max(16) })
const readSchema = z.object({
  conversationId: z.number().int().positive(),
  messageId: z.number().int().positive(),
})
const typingSchema = z.object({ conversationId: z.number().int().positive() })

// сколько вкладок/устройств у юзера онлайн
const onlineSockets = new Map<number, number>()
const MAX_SOCKETS_PER_USER = config.isTest ? 1000 : 20
// новые подключения с одного IP; переподключение после обрыва — это одно-два в минуту
const connectLimiter = createKeyedLimiter(config.isTest ? 10_000 : 60, 60_000)

// IP клиента с учётом прокси — так же, как его считает express при trust proxy
function clientIp(req: IncomingMessage) {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const chain = [...forwarded, req.socket.remoteAddress ?? '']
  return chain[Math.max(0, chain.length - 1 - config.trustProxyHops)]
}

export function isOnline(userId: number) {
  return (onlineSockets.get(userId) ?? 0) > 0
}

export function createSocketServer(httpServer: HttpServer) {
  const io = new Server<any, any, any, SocketData>(httpServer, {
    cors: { origin: config.clientOrigins, credentials: true },
    // к WebSocket браузер CORS не применяет — Origin проверяем сами; без Origin бывает только same-origin polling
    // вызывается только на новое подключение, не на каждый polling-запрос
    allowRequest: (req, cb) => {
      const origin = req.headers.origin
      cb(null, (!origin || isAllowedOrigin(origin)) && connectLimiter(clientIp(req)))
    },
    maxHttpBufferSize: 64 * 1024,
    pingInterval: 20_000,
    pingTimeout: 20_000,
  })
  setIO(io)

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookie(socket.handshake.headers.cookie ?? '')
      const session = await findSession(cookies[SESSION_COOKIE])
      if (!session) return next(new Error('unauthorized'))
      if ((onlineSockets.get(session.userId) ?? 0) >= MAX_SOCKETS_PER_USER) return next(new Error('too many connections'))
      socket.data = { userId: session.userId, username: session.user.username, sessionId: session.id }
      next()
    } catch (err) {
      console.error('socket auth failed', err)
      next(new Error('unauthorized'))
    }
  })

  io.on('connection', (socket) => {
    onConnect(io, socket).catch((err) => {
      console.error('socket connect failed', err)
      socket.disconnect(true)
    })
  })

  return io
}

async function onConnect(io: Server, socket: AppSocket) {
  const { userId, sessionId } = socket.data

  // Подписки на события вешаем сразу, до await — иначе сообщения,
  // отправленные в первые миллисекунды после connect, потеряются
  registerHandlers(io, socket)

  // Тоже до await: если сокет отвалится, пока грузим комнаты, счётчик онлайна не должен залипнуть
  let counted = false
  // Комнаты читаем в disconnecting — к событию disconnect socket.io их уже очистил
  socket.on('disconnecting', () => {
    if (!counted) return
    const left = (onlineSockets.get(userId) ?? 1) - 1
    if (left > 0) {
      onlineSockets.set(userId, left)
      return
    }
    onlineSockets.delete(userId)
    const lastSeenAt = new Date()
    const convRooms = [...socket.rooms].filter((r) => r.startsWith('conv:'))
    if (convRooms.length) socket.to(convRooms).emit('presence', { userId, online: false, lastSeenAt })
    prisma.user.update({ where: { id: userId }, data: { lastSeenAt } }).catch(() => {})
  })

  const memberships = await prisma.conversationMember.findMany({
    where: { userId },
    select: { conversationId: true },
  })
  if (socket.disconnected) return

  const rooms = memberships.map((m) => convRoom(m.conversationId))
  socket.join([userRoom(userId), sessionRoom(sessionId), ...rooms])

  counted = true
  const count = (onlineSockets.get(userId) ?? 0) + 1
  onlineSockets.set(userId, count)
  if (count === 1 && rooms.length) {
    socket.to(rooms).emit('presence', { userId, online: true })
  }

  socket.emit('ready')
}

function registerHandlers(io: Server, socket: AppSocket) {
  const { userId, username } = socket.data
  // 20 сообщений за 10 секунд — с запасом для живого человека, но флуд режет
  const messageLimiter = createRateLimiter(20, 10_000)
  const typingLimiter = createRateLimiter(10, 5_000)

  socket.on('message:send', async (payload: unknown, ack?: Ack) => {
    await handle(ack, async () => {
      if (!messageLimiter()) throw new HttpError(429, 'Слишком часто, подожди пару секунд')

      const data = sendSchema.parse(payload)
      const { message, duplicate } = await sendMessage(userId, data.conversationId, data.body, data.clientId, data.replyToId ?? null)

      // При дубле не рассылаем повторно — остальные уже получили его в первый раз
      if (!duplicate) {
        // на случай, если комнату ещё не подцепили (чат создан с другого устройства)
        socket.join(convRoom(data.conversationId))
        io.to(convRoom(data.conversationId)).emit('message:new', message)
      }
      return { message }
    })
  })

  socket.on('message:react', async (payload: unknown, ack?: Ack) => {
    await handle(ack, async () => {
      if (!messageLimiter()) throw new HttpError(429, 'Слишком часто, подожди пару секунд')
      const data = reactSchema.parse(payload)
      return { reactions: await toggleReaction(userId, data.messageId, data.emoji) }
    })
  })

  socket.on('conversation:read', async (payload: unknown, ack?: Ack) => {
    await handle(ack, async () => {
      const data = readSchema.parse(payload)
      const changed = await markRead(userId, data.conversationId, data.messageId)
      if (changed) {
        io.to(convRoom(data.conversationId)).emit('conversation:read', { ...data, userId })
      }
      return {}
    })
  })

  socket.on('typing', (payload: unknown) => {
    const parsed = typingSchema.safeParse(payload)
    if (!parsed.success || !typingLimiter()) return
    const room = convRoom(parsed.data.conversationId)
    // быстрая проверка без БД: в комнате сокет только если он участник
    if (!socket.rooms.has(room)) return
    socket.to(room).emit('typing', { conversationId: parsed.data.conversationId, userId, username })
  })

  // Отвечаем только про тех, с кем есть общий чат, — их статус и так приходит
  // через события presence. Иначе можно следить за онлайном любого пользователя
  socket.on('presence:get', async (payload: unknown, ack?: Ack) => {
    const ids = z.array(z.number().int().positive()).max(500).safeParse(payload)
    if (!ids.success || typeof ack !== 'function') return
    await handle(ack, async () => {
      const candidates = [...new Set(ids.data)].filter(isOnline)
      if (candidates.length === 0) return { online: [] }
      const visible = await prisma.conversationMember.findMany({
        where: { userId: { in: candidates }, conversation: { members: { some: { userId } } } },
        select: { userId: true },
        distinct: ['userId'],
      })
      return { online: visible.map((v) => v.userId) }
    })
  })
}

async function handle(ack: Ack | undefined, fn: () => Promise<Record<string, unknown>>) {
  try {
    const result = await fn()
    if (typeof ack === 'function') ack({ ok: true, ...result })
  } catch (err) {
    let error = 'Что-то пошло не так'
    if (err instanceof HttpError) error = err.message
    else if (err instanceof ZodError) error = 'Некорректные данные'
    else console.error('socket handler error', err)
    if (typeof ack === 'function') ack({ ok: false, error })
  }
}
