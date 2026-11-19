export const ROLES = ['user', 'moderator', 'admin'] as const
export type Role = (typeof ROLES)[number]

export function asRole(value: string): Role {
  return (ROLES as readonly string[]).includes(value) ? (value as Role) : 'user'
}

export const isStaff = (role: string) => role === 'moderator' || role === 'admin'
export const isAdmin = (role: string) => role === 'admin'
