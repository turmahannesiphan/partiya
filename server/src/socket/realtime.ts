import type { Server } from 'socket.io'

// REST-роутам иногда нужно что-то отправить в сокеты (системное сообщение,
// добавить юзера в комнату). Чтобы не тащить io через все слои — держим его тут.
let io: Server | null = null

export function setIO(server: Server) {
  io = server
}

export const convRoom = (id: number) => `conv:${id}`
export const userRoom = (id: number) => `user:${id}`
export const sessionRoom = (id: number) => `session:${id}`

export function joinConversation(userIds: number[], conversationId: number) {
  if (!io || userIds.length === 0) return
  io.in(userIds.map(userRoom)).socketsJoin(convRoom(conversationId))
}

export function leaveConversation(userId: number, conversationId: number) {
  io?.in(userRoom(userId)).socketsLeave(convRoom(conversationId))
}

export function emitToConversation(conversationId: number, event: string, payload: unknown) {
  io?.to(convRoom(conversationId)).emit(event, payload)
}

// Игру или группу удалили: участники убирают чат из списка, сокеты выходят из комнаты
export function closeConversation(conversationId: number) {
  if (!io) return
  io.to(convRoom(conversationId)).emit('conversation:removed', { conversationId })
  io.in(convRoom(conversationId)).socketsLeave(convRoom(conversationId))
}

export function disconnectUser(userId: number) {
  io?.in(userRoom(userId)).disconnectSockets(true)
}

export function disconnectSession(sessionId: number) {
  io?.in(sessionRoom(sessionId)).disconnectSockets(true)
}
