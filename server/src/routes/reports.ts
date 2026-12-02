import { Router } from 'express'
import { z } from 'zod'

import { id } from '../lib/validation'
import { currentUser } from '../middleware/auth'
import { createReport } from '../services/reports'

export const reportsRouter = Router()

reportsRouter.post('/', async (req, res) => {
  const data = z
    .object({
      messageId: id.optional(),
      userId: id.optional(),
      reason: z.string().trim().min(3, 'Опиши в паре слов, что не так').max(500),
    })
    .parse(req.body)
  await createReport(currentUser(req).id, data)
  res.status(201).json({})
})
