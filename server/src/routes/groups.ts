import { Router } from 'express'
import { z } from 'zod'

import { id } from '../lib/validation'
import { currentUser } from '../middleware/auth'
import { createLimiter } from '../middleware/rateLimit'
import { createGroup, deleteOwnGroup, getGroup, joinGroup, leaveGroup, listGroups } from '../services/groups'

export const groupsRouter = Router()

groupsRouter.get('/', async (req, res) => {
  // без cityId показываем группы со всех городов — их немного, и онлайн-группы тоже нужны
  const cityId = id.optional().parse(req.query.cityId || undefined)
  const q = z.string().trim().max(50).optional().parse(req.query.q || undefined)
  res.json({ groups: await listGroups(currentUser(req).id, { cityId, q }) })
})

groupsRouter.post('/', createLimiter, async (req, res) => {
  const data = z
    .object({
      name: z.string().trim().min(3, 'Минимум 3 символа').max(60),
      description: z.string().trim().max(500).default(''),
    })
    .parse(req.body)
  res.status(201).json({ group: await createGroup(currentUser(req).id, data) })
})

groupsRouter.get('/:id', async (req, res) => {
  res.json({ group: await getGroup(currentUser(req).id, id.parse(req.params.id)) })
})

groupsRouter.post('/:id/join', async (req, res) => {
  const me = currentUser(req)
  res.json({ group: await joinGroup(me.id, me.username, id.parse(req.params.id)) })
})

groupsRouter.post('/:id/leave', async (req, res) => {
  const me = currentUser(req)
  res.json({ group: await leaveGroup(me.id, me.username, id.parse(req.params.id)) })
})

groupsRouter.delete('/:id', async (req, res) => {
  await deleteOwnGroup(currentUser(req).id, id.parse(req.params.id))
  res.status(204).end()
})
