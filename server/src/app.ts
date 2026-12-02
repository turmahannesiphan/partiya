import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

import cookieParser from 'cookie-parser'
import express, { type NextFunction, type Request, type Response } from 'express'
import helmet from 'helmet'
import { ZodError } from 'zod'

import { config } from './config'
import { HttpError } from './lib/errors'
import { isStaff } from './lib/roles'
import { checkOrigin, loadSession, requireAuth, requireRole } from './middleware/auth'
import { apiIpLimiter, apiUserLimiter } from './middleware/rateLimit'
import { adminRouter } from './routes/admin'
import { authRouter } from './routes/auth'
import { conversationsRouter } from './routes/conversations'
import { gamesRouter } from './routes/games'
import { groupsRouter } from './routes/groups'
import { meRouter } from './routes/me'
import { metaRouter } from './routes/meta'
import { reportsRouter } from './routes/reports'
import { usersRouter } from './routes/users'
import { createSocketServer } from './socket'

export function createApp() {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', config.trustProxyHops)

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'img-src': ["'self'", 'data:', 'https://tile.openstreetmap.org'],
          'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          'font-src': ["'self'", 'https://fonts.gstatic.com'],
          // только свой адрес; ws(s)-вариант явно — старые Safari не считают его за 'self'
          'connect-src': ["'self'", ...config.clientOrigins.map((o) => o.replace(/^http/, 'ws'))],
        },
      },
      // OpenStreetMap не отдаёт тайлы без Referer (по умолчанию helmet его вырезает).
      // Чужим сайтам уходит только адрес нашего сайта, без пути страницы
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  )
  app.use(express.json({ limit: '50kb' }))
  app.use(cookieParser())

  // хостинг дёргает это, чтобы понять, что сервер поднялся
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true })
  })

  const api = express.Router()
  api.use(apiIpLimiter)
  api.use(checkOrigin)
  api.use(loadSession)
  api.use(apiUserLimiter)
  api.use('/auth', authRouter)
  api.use('/me', requireAuth, meRouter)
  api.use('/users', requireAuth, usersRouter)
  api.use('/conversations', requireAuth, conversationsRouter)
  api.use('/games', requireAuth, gamesRouter)
  api.use('/groups', requireAuth, groupsRouter)
  api.use('/reports', requireAuth, reportsRouter)
  api.use('/admin', requireAuth, requireRole(isStaff), adminRouter)
  api.use('/', requireAuth, metaRouter)
  app.use('/api', api)

  // в проде отдаём собранный фронт тем же сервером
  const clientDist = path.resolve(__dirname, '../../client/dist')
  if (config.isProd && fs.existsSync(clientDist)) {
    app.use(express.static(clientDist))
    app.get(/^\/(?!api|socket\.io).*/, (_req, res) => res.sendFile(path.join(clientDist, 'index.html')))
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      const fields: Record<string, string> = {}
      for (const issue of err.issues) {
        const key = issue.path.join('.') || '_'
        fields[key] ??= issue.message
      }
      res.status(400).json({ error: 'Проверь введённые данные', fields })
      return
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, fields: err.fields })
      return
    }
    // битый JSON от express.json
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Некорректный JSON' })
      return
    }
    // тело больше лимита (сообщение, фото профиля)
    if (typeof err === 'object' && err && 'type' in err && err.type === 'entity.too.large') {
      res.status(413).json({ error: 'Слишком большой файл или запрос' })
      return
    }
    console.error(err)
    res.status(500).json({ error: 'Ошибка сервера' })
  })

  const server = http.createServer(app)
  const io = createSocketServer(server)
  return { app, server, io }
}
