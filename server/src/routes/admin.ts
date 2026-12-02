import { Router } from 'express'
import { z } from 'zod'

import { isAdmin } from '../lib/roles'
import { id } from '../lib/validation'
import { currentUser, requireRole } from '../middleware/auth'
import {
  createLocation,
  deleteGame,
  deleteGroup,
  deleteLocation,
  listAllGames,
  listAllGroups,
  listLocations,
  listUsers,
  setBlocked,
  setRole,
  updateLocation,
} from '../services/admin'
import { deleteMessage } from '../services/chat'
import { listReports, resolveReport } from '../services/reports'

// Весь роутер — для модераторов и админа (проверка в app.ts), отдельные действия — только админу
export const adminRouter = Router()
const adminOnly = requireRole(isAdmin)

adminRouter.get('/users', adminOnly, async (req, res) => {
  const q = z.string().trim().max(254).optional().parse(req.query.q || undefined)
  res.json({ users: await listUsers(q) })
})

adminRouter.post('/users/:id/block', adminOnly, async (req, res) => {
  res.json({ user: await setBlocked(currentUser(req).id, id.parse(req.params.id), true) })
})

adminRouter.post('/users/:id/unblock', adminOnly, async (req, res) => {
  res.json({ user: await setBlocked(currentUser(req).id, id.parse(req.params.id), false) })
})

adminRouter.patch('/users/:id/role', adminOnly, async (req, res) => {
  const { role } = z.object({ role: z.enum(['user', 'moderator']) }).parse(req.body)
  res.json({ user: await setRole(currentUser(req).id, id.parse(req.params.id), role) })
})

adminRouter.get('/games', async (_req, res) => {
  res.json({ games: await listAllGames() })
})

adminRouter.delete('/games/:id', async (req, res) => {
  await deleteGame(id.parse(req.params.id))
  res.status(204).end()
})

adminRouter.get('/groups', async (_req, res) => {
  res.json({ groups: await listAllGroups() })
})

adminRouter.delete('/groups/:id', async (req, res) => {
  await deleteGroup(id.parse(req.params.id))
  res.status(204).end()
})

adminRouter.delete('/messages/:id', async (req, res) => {
  await deleteMessage(currentUser(req), id.parse(req.params.id))
  res.status(204).end()
})

const locationSchema = z.object({
  name: z.string().trim().min(2, 'Минимум 2 символа').max(80),
  address: z.string().trim().min(3, 'Укажи адрес').max(120),
  kind: z.enum(['club', 'anticafe', 'bar', 'library']),
  description: z.string().trim().max(500).default(''),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  recommended: z.boolean().default(false),
  cityId: id,
})

adminRouter.get('/locations', async (req, res) => {
  res.json({ locations: await listLocations(id.optional().parse(req.query.cityId || undefined)) })
})

adminRouter.post('/locations', async (req, res) => {
  res.status(201).json({ location: await createLocation(locationSchema.parse(req.body)) })
})

adminRouter.put('/locations/:id', async (req, res) => {
  res.json({ location: await updateLocation(id.parse(req.params.id), locationSchema.parse(req.body)) })
})

adminRouter.delete('/locations/:id', async (req, res) => {
  await deleteLocation(id.parse(req.params.id))
  res.status(204).end()
})

adminRouter.get('/reports', async (req, res) => {
  const status = z.enum(['open', 'resolved']).default('open').parse(req.query.status || undefined)
  res.json({ reports: await listReports(status) })
})

adminRouter.post('/reports/:id/resolve', async (req, res) => {
  await resolveReport(id.parse(req.params.id))
  res.status(204).end()
})
