import { http } from './http'
import type {
  AdminGame,
  AdminGroup,
  AdminLocation,
  AdminReport,
  AdminUser,
  City,
  ConversationDetail,
  ConversationSummary,
  Game,
  Group,
  Interest,
  Location,
  LocationInput,
  Me,
  Message,
  SuggestedUser,
  User,
} from './types'

export { ApiError } from './http'

export const authApi = {
  me: () => http<{ user: Me }>('/auth/me'),
  login: (login: string, password: string) => http<{ user: Me }>('/auth/login', { method: 'POST', body: { login, password } }),
  register: (data: { email: string; username: string; password: string; passwordConfirm: string }) =>
    http<{ user: Me }>('/auth/register', { method: 'POST', body: data }),
  logout: () => http<void>('/auth/logout', { method: 'POST' }),
  changePassword: (data: { currentPassword: string; password: string; passwordConfirm: string }) =>
    http<void>('/auth/password', { method: 'POST', body: data }),
  logoutOthers: () => http<{ count: number }>('/auth/logout-others', { method: 'POST' }),
  usernameAvailable: (username: string) =>
    http<{ available: boolean; reason: string | null }>(`/auth/username-available?username=${encodeURIComponent(username)}`),
}

export const meApi = {
  setCity: (cityId: number) => http<{ user: Me }>('/me/city', { method: 'PATCH', body: { cityId } }),
  setInterests: (interestIds: number[]) => http<{ user: Me }>('/me/interests', { method: 'PUT', body: { interestIds } }),
  completeOnboarding: () => http<{ user: Me }>('/me/onboarding/complete', { method: 'POST' }),
  update: (data: { bio: string }) => http<{ user: Me }>('/me', { method: 'PATCH', body: data }),
  setAvatar: (jpeg: Blob) => http<{ user: Me }>('/me/avatar', { method: 'PUT', body: jpeg }),
  removeAvatar: () => http<{ user: Me }>('/me/avatar', { method: 'DELETE' }),
}

export const reportsApi = {
  create: (data: { messageId?: number; userId?: number; reason: string }) => http<void>('/reports', { method: 'POST', body: data }),
}

export const metaApi = {
  cities: () => http<{ cities: City[] }>('/cities'),
  interests: () => http<{ interests: Interest[] }>('/interests'),
  locations: (cityId?: number) => http<{ locations: Location[] }>(`/locations${cityId ? `?cityId=${cityId}` : ''}`),
}

export const usersApi = {
  suggested: () => http<{ users: SuggestedUser[] }>('/users/suggested'),
  search: (q: string) => http<{ users: User[] }>(`/users/search?q=${encodeURIComponent(q)}`),
  profile: (username: string) => http<{ user: User & { blockedByMe: boolean } }>(`/users/${encodeURIComponent(username)}`),
  block: (id: number) => http<void>(`/users/${id}/block`, { method: 'POST' }),
  unblock: (id: number) => http<void>(`/users/${id}/block`, { method: 'DELETE' }),
}

export type CreateGameData = {
  title: string
  gameName: string
  description: string
  place: string
  startsAt: string
  maxPlayers: number
  locationId: number | null
  placeLat?: number | null
  placeLng?: number | null
}

export const gamesApi = {
  list: () => http<{ games: Game[] }>('/games'),
  get: (id: number) => http<{ game: Game }>(`/games/${id}`),
  create: (data: CreateGameData) => http<{ game: Game }>('/games', { method: 'POST', body: data }),
  update: (id: number, data: CreateGameData) => http<{ game: Game }>(`/games/${id}`, { method: 'PUT', body: data }),
  geocode: (q: string) => http<{ point: { lat: number; lng: number } | null }>(`/games/geocode?q=${encodeURIComponent(q)}`),
  cancel: (id: number) => http<void>(`/games/${id}`, { method: 'DELETE' }),
  join: (id: number) => http<{ game: Game }>(`/games/${id}/join`, { method: 'POST' }),
  leave: (id: number) => http<{ game: Game }>(`/games/${id}/leave`, { method: 'POST' }),
}

export const groupsApi = {
  list: (q = '') => http<{ groups: Group[] }>(`/groups${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  get: (id: number) => http<{ group: Group }>(`/groups/${id}`),
  create: (data: { name: string; description: string }) => http<{ group: Group }>('/groups', { method: 'POST', body: data }),
  join: (id: number) => http<{ group: Group }>(`/groups/${id}/join`, { method: 'POST' }),
  remove: (id: number) => http<void>(`/groups/${id}`, { method: 'DELETE' }),
  leave: (id: number) => http<{ group: Group }>(`/groups/${id}/leave`, { method: 'POST' }),
}

export const chatApi = {
  list: () => http<{ conversations: ConversationSummary[] }>('/conversations'),
  get: (id: number) => http<{ conversation: ConversationDetail }>(`/conversations/${id}`),
  messages: (id: number, params: { before?: number; after?: number; limit?: number } = {}) => {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v))
    return http<{ messages: Message[]; hasMore: boolean }>(`/conversations/${id}/messages?${qs}`)
  },
  openDirect: (userId: number) => http<{ conversationId: number }>('/conversations/direct', { method: 'POST', body: { userId } }),
}

export const adminApi = {
  users: (q = '') => http<{ users: AdminUser[] }>(`/admin/users${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  block: (id: number) => http<{ user: AdminUser }>(`/admin/users/${id}/block`, { method: 'POST' }),
  unblock: (id: number) => http<{ user: AdminUser }>(`/admin/users/${id}/unblock`, { method: 'POST' }),
  setRole: (id: number, role: 'user' | 'moderator') => http<{ user: AdminUser }>(`/admin/users/${id}/role`, { method: 'PATCH', body: { role } }),
  games: () => http<{ games: AdminGame[] }>('/admin/games'),
  deleteGame: (id: number) => http<void>(`/admin/games/${id}`, { method: 'DELETE' }),
  groups: () => http<{ groups: AdminGroup[] }>('/admin/groups'),
  deleteGroup: (id: number) => http<void>(`/admin/groups/${id}`, { method: 'DELETE' }),
  deleteMessage: (id: number) => http<void>(`/admin/messages/${id}`, { method: 'DELETE' }),
  locations: () => http<{ locations: AdminLocation[] }>('/admin/locations'),
  createLocation: (data: LocationInput) => http<{ location: AdminLocation }>('/admin/locations', { method: 'POST', body: data }),
  updateLocation: (id: number, data: LocationInput) => http<{ location: AdminLocation }>(`/admin/locations/${id}`, { method: 'PUT', body: data }),
  deleteLocation: (id: number) => http<void>(`/admin/locations/${id}`, { method: 'DELETE' }),
  reports: (status: 'open' | 'resolved' = 'open') => http<{ reports: AdminReport[] }>(`/admin/reports?status=${status}`),
  resolveReport: (id: number) => http<void>(`/admin/reports/${id}/resolve`, { method: 'POST' }),
}
