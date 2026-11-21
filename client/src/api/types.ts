export type Role = 'user' | 'moderator' | 'admin'

export type Level = {
  // null — бесконечный уровень (администратор)
  level: number | null
  title: string
  xp: number
  levelStartXp: number
  nextLevelXp: number | null
}

export type City = { id: number; name: string; lat: number; lng: number }
export type Interest = { id: number; slug: string; name: string }

export type User = {
  id: number
  username: string
  bio: string
  lastSeenAt: string
  city: { id: number; name: string } | null
  interests: Interest[]
  role: Role
  level: Level
  avatarVersion: number
}

export type OnboardingStep = 'city' | 'interests' | 'tutorial' | 'done'

export type Me = User & { email: string; onboardingStep: OnboardingStep; hasAvatar: boolean }

export type SuggestedUser = User & { commonInterests: number[] }

export type Location = {
  id: number
  name: string
  address: string
  kind: 'club' | 'anticafe' | 'bar' | 'library'
  description: string
  lat: number
  lng: number
  rating: number | null
  recommended: boolean
}

export type Game = {
  id: number
  title: string
  gameName: string
  description: string
  place: string
  startsAt: string
  maxPlayers: number
  playersCount: number
  host: { id: number; username: string }
  location: Pick<Location, 'id' | 'name' | 'address' | 'lat' | 'lng'> | null
  city: { id: number; name: string }
  // метка на карте: площадка или своё место; null — места на карте нет
  point: { lat: number; lng: number } | null
  joined: boolean
  conversationId: number
}

export type Group = {
  id: number
  name: string
  description: string
  owner: { id: number; username: string }
  city: { id: number; name: string } | null
  membersCount: number
  joined: boolean
  conversationId: number
}

export type Message = {
  id: number
  conversationId: number
  body: string
  kind: 'text' | 'system'
  clientId: string | null
  createdAt: string
  // удалено модератором, body пустой
  deleted?: boolean
  sender: { id: number; username: string } | null
  replyTo?: ReplyPreview | null
  reactions?: ReactionGroup[]
}

export type ReplyPreview = { id: number; body: string; deleted: boolean; sender: { username: string } | null }
export type ReactionGroup = { emoji: string; userIds: number[] }

export const REACTIONS = ['👍', '❤️', '😂', '🎲', '🔥', '😮'] as const

export type ConversationType = 'direct' | 'group' | 'game'

export type ConversationSummary = {
  id: number
  type: ConversationType
  title: string
  peer: { id: number; username: string; level: number | null } | null
  groupId: number | null
  gameId: number | null
  gameStartsAt: string | null
  memberCount: number
  lastMessage: Message | null
  lastMessageAt: string
  lastReadMessageId: number
  unread: number
}

export type ConversationMember = {
  id: number
  username: string
  level: number | null
  role: 'owner' | 'member'
  lastReadMessageId: number
}

export type ConversationDetail = {
  id: number
  type: ConversationType
  title: string
  // false — модератор смотрит чат, в котором не состоит
  isMember: boolean
  // только в личке: 'me' — я заблокировал собеседника, 'peer' — он меня
  block: 'me' | 'peer' | null
  group: { id: number; name: string; description: string } | null
  game: { id: number; title: string; startsAt: string; maxPlayers: number; gameName: string } | null
  members: ConversationMember[]
}

export type AdminUser = {
  id: number
  username: string
  email: string
  role: Role
  level: Level
  blockedAt: string | null
  createdAt: string
  lastSeenAt: string
}

export type AdminGame = {
  id: number
  title: string
  startsAt: string
  host: { id: number; username: string }
  city: { id: number; name: string }
  playersCount: number
  maxPlayers: number
  conversationId: number
}

export type AdminGroup = {
  id: number
  name: string
  createdAt: string
  owner: { id: number; username: string }
  city: { id: number; name: string } | null
  membersCount: number
  conversationId: number
}

export type AdminLocation = Location & { cityId: number; city: { id: number; name: string } }

export type LocationInput = {
  name: string
  address: string
  kind: Location['kind']
  description: string
  lat: number
  lng: number
  recommended: boolean
  cityId: number
}

export type AdminReport = {
  id: number
  reason: string
  status: 'open' | 'resolved'
  createdAt: string
  reporter: { id: number; username: string }
  reportedUser: { id: number; username: string; blocked: boolean } | null
  message: { id: number; body: string; deleted: boolean; conversationId: number; isDirect: boolean } | null
}
