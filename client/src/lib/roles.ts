import type { Role } from '../api/types'

export const isStaff = (role: Role | undefined) => role === 'moderator' || role === 'admin'
export const isAdmin = (role: Role | undefined) => role === 'admin'

export const ROLE_LABEL: Record<Role, string> = {
  user: 'Игрок',
  moderator: 'Модератор',
  admin: 'Администратор',
}
