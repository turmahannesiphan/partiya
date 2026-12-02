import { Router } from 'express'

import { prisma } from '../db'
import { id } from '../lib/validation'
import { currentUser } from '../middleware/auth'

export const metaRouter = Router()

metaRouter.get('/cities', async (_req, res) => {
  const cities = await prisma.city.findMany({ orderBy: { name: 'asc' } })
  res.json({ cities })
})

metaRouter.get('/interests', async (_req, res) => {
  const interests = await prisma.interest.findMany({ orderBy: { id: 'asc' } })
  res.json({ interests })
})

metaRouter.get('/locations', async (req, res) => {
  let cityId = id.optional().parse(req.query.cityId || undefined)
  if (!cityId) {
    const user = await prisma.user.findUnique({ where: { id: currentUser(req).id }, select: { cityId: true } })
    cityId = user?.cityId ?? undefined
  }
  if (!cityId) {
    res.json({ locations: [] })
    return
  }

  const locations = await prisma.location.findMany({
    where: { cityId },
    orderBy: [{ recommended: 'desc' }, { rating: 'desc' }],
  })
  res.json({ locations })
})
