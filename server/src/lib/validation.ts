import { z } from 'zod'

export const id = z.coerce.number().int().positive()

export const RESERVED_USERNAMES = new Set(['admin', 'support', 'system', 'partiya', 'moderator', 'root'])

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{3,20}$/, 'От 3 до 20 символов: латиница, цифры и _')
  .refine((u) => !RESERVED_USERNAMES.has(u), 'Этот ник занят')

// bcrypt молча обрезает всё после 72 байт, поэтому длиннее не пускаем
export const passwordSchema = z
  .string()
  .min(8, 'Минимум 8 символов')
  .refine((p) => Buffer.byteLength(p, 'utf8') <= 72, 'Слишком длинный пароль')
  .refine((p) => /\p{L}/u.test(p) && /\d/.test(p), 'Нужны буквы и хотя бы одна цифра')

export const emailSchema = z.string().trim().toLowerCase().max(254).email('Некорректный email')
