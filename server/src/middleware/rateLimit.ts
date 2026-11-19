import rateLimit from 'express-rate-limit'
import { config } from '../config'

// Лимит на создание игр и групп — по пользователю, а не по IP: за одним NAT
// может сидеть целый клуб, а спамер с одного аккаунта упирается сразу
export const createLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: config.isTest ? 1000 : 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.userId}`,
  message: { error: 'Слишком много новых игр и групп за час, попробуй позже' },
})
