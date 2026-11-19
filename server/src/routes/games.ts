import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../db'
import { id } from '../lib/validation'
import { currentUser } from '../middleware/auth'
import { createLimiter } from '../middleware/rateLimit'
import { cancelGame, createGame, getGame, joinGame, leaveGame, listGames, updateGame } from '../services/games'

export const gamesRouter = Router()

const createSchema = z.object({
  title: z.string().trim().min(3, 'Минимум 3 символа').max(80),
  gameName: z.string().trim().max(80).default(''),
  description: z.string().trim().max(1000).default(''),
  place: z.string().trim().max(120).default(''),
  startsAt: z.coerce.date({ error: 'Укажи дату и время' }),
  maxPlayers: z.coerce.number().int().min(2, 'Хотя бы 2 игрока').max(30, 'Не больше 30'),
  locationId: id.nullish(),
})

gamesRouter.get('/', async (req, res) => {
  const me = currentUser(req)
  let cityId = id.optional().parse(req.query.cityId || undefined)
  if (!cityId) {
    const user = await prisma.user.findUnique({ where: { id: me.id }, select: { cityId: true } })
    cityId = user?.cityId ?? undefined
  }
  res.json({ games: await listGames(me.id, cityId) })
})

gamesRouter.post('/', createLimiter, async (req, res) => {
  const game = await createGame(currentUser(req).id, createSchema.parse(req.body))
  res.status(201).json({ game })
})

gamesRouter.get('/:id', async (req, res) => {
  res.json({ game: await getGame(currentUser(req).id, id.parse(req.params.id)) })
})

gamesRouter.post('/:id/join', async (req, res) => {
  const me = currentUser(req)
  res.json({ game: await joinGame(me.id, me.username, id.parse(req.params.id)) })
})

gamesRouter.post('/:id/leave', async (req, res) => {
  const me = currentUser(req)
  res.json({ game: await leaveGame(me.id, me.username, id.parse(req.params.id)) })
})

gamesRouter.put('/:id', async (req, res) => {
  res.json({ game: await updateGame(currentUser(req).id, id.parse(req.params.id), createSchema.parse(req.body)) })
})

gamesRouter.delete('/:id', async (req, res) => {
  await cancelGame(currentUser(req).id, id.parse(req.params.id))
  res.status(204).end()
})
