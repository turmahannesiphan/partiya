import { Router } from 'express'
import { z } from 'zod'

import { id } from '../lib/validation'
import { currentUser } from '../middleware/auth'
import { getConversation, getMessages, listConversations, openDirect } from '../services/chat'

export const conversationsRouter = Router()

conversationsRouter.get('/', async (req, res) => {
  res.json({ conversations: await listConversations(currentUser(req).id) })
})

conversationsRouter.post('/direct', async (req, res) => {
  const { userId } = z.object({ userId: id }).parse(req.body)
  const conversationId = await openDirect(currentUser(req).id, userId)
  res.json({ conversationId })
})

conversationsRouter.get('/:id', async (req, res) => {
  res.json({ conversation: await getConversation(currentUser(req), id.parse(req.params.id)) })
})

const messagesQuery = z.object({
  before: id.optional(),
  after: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

conversationsRouter.get('/:id/messages', async (req, res) => {
  const query = messagesQuery.parse(req.query)
  res.json(await getMessages(currentUser(req), id.parse(req.params.id), query))
})
