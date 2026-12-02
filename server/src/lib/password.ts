import bcrypt from 'bcryptjs'

import { config } from '../config'

// Если юзера нет, всё равно гоняем bcrypt — иначе по времени ответа
// можно понять, какие логины существуют
const dummyHash = bcrypt.hashSync('timing-safe-dummy-password', config.bcryptRounds)

export function hashPassword(password: string) {
  return bcrypt.hash(password, config.bcryptRounds)
}

export async function verifyPassword(password: string, hash: string | null | undefined) {
  if (!hash) {
    await bcrypt.compare(password, dummyHash)
    return false
  }
  return bcrypt.compare(password, hash)
}
