import { Router } from 'express'
import { z } from 'zod'

import { prisma } from '../db'
import { id } from '../lib/validation'
import { currentUser } from '../middleware/auth'
import { blockUser, unblockUser } from '../services/blocks'
import { getProfile, searchUsers, suggestPlayers } from '../services/users'

export const usersRouter = Router()

usersRouter.get('/suggested', async (req, res) => {
  res.json({ users: await suggestPlayers(currentUser(req).id) })
})

usersRouter.get('/search', async (req, res) => {
  const q = z.string().trim().min(2).max(20).safeParse(req.query.q)
  if (!q.success) {
    res.json({ users: [] })
    return
  }
  res.json({ users: await searchUsers(currentUser(req).id, q.data) })
})

// прозрачный пиксель вместо 404: у кого фото нет, под картинкой видна буква-аватар
const EMPTY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')

usersRouter.get('/:id/avatar', async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: id.parse(req.params.id) }, select: { avatar: true } })
  res.set('Cache-Control', 'private, max-age=300')
  if (user?.avatar) res.type('image/jpeg').send(Buffer.from(user.avatar))
  else res.type('image/png').send(EMPTY_PNG)
})

usersRouter.get('/:username', async (req, res) => {
  const username = z.string().toLowerCase().max(20).parse(req.params.username)
  res.json({ user: await getProfile(currentUser(req).id, username) })
})

usersRouter.post('/:id/block', async (req, res) => {
  await blockUser(currentUser(req).id, id.parse(req.params.id))
  res.status(204).end()
})

usersRouter.delete('/:id/block', async (req, res) => {
  await unblockUser(currentUser(req).id, id.parse(req.params.id))
  res.status(204).end()
})
