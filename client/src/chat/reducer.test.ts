import { describe, expect, it } from 'vitest'
import type { ConversationSummary, Message } from '../api/types'
import { chatReducer, initialState, type ChatState } from './reducer'

const msg = (id: number, extra: Partial<Message> = {}): Message => ({
  id,
  conversationId: 1,
  body: `msg ${id}`,
  kind: 'text',
  clientId: null,
  createdAt: new Date(2026, 0, 1, 12, 0, id).toISOString(),
  sender: { id: 2, username: 'bob' },
  ...extra,
})

const conv = { id: 1, lastReadMessageId: 0, unread: 0, lastMessage: null, lastMessageAt: new Date(0).toISOString() } as ConversationSummary

function loadingState(): ChatState {
  const s = chatReducer({ ...initialState, conversations: [conv] }, { type: 'thread/loading', id: 1 })
  return s
}

describe('chatReducer', () => {
  it('своё сообщение, подтверждённое во время первой загрузки ленты, не пропадает', () => {
    let s = loadingState()
    const clientId = 'c-1'
    s = chatReducer(s, {
      type: 'message/pending',
      message: { ...msg(-1, { clientId, sender: { id: 1, username: 'me' } }), status: 'sending' },
    })
    s = chatReducer(s, { type: 'message/received', message: msg(10, { clientId, sender: { id: 1, username: 'me' } }), myId: 1 })
    // ответ GET ушёл раньше, чем сообщение сохранилось, — в нём пусто
    s = chatReducer(s, { type: 'thread/loaded', id: 1, messages: [], hasMore: false, mode: 'replace' })

    expect(s.threads[1].items.map((m) => m.id)).toEqual([10])
  })

  it('чужое сообщение из сокета во время загрузки тоже остаётся, без дублей', () => {
    let s = loadingState()
    s = chatReducer(s, { type: 'message/received', message: msg(5), myId: 1 })
    s = chatReducer(s, { type: 'thread/loaded', id: 1, messages: [msg(3), msg(4), msg(5)], hasMore: false, mode: 'replace' })

    expect(s.threads[1].items.map((m) => m.id)).toEqual([3, 4, 5])
  })

  it('неотправленное сообщение остаётся в конце после загрузки', () => {
    let s = loadingState()
    s = chatReducer(s, { type: 'message/pending', message: { ...msg(-1, { clientId: 'x' }), status: 'sending' } })
    s = chatReducer(s, { type: 'thread/loaded', id: 1, messages: [msg(1)], hasMore: false, mode: 'replace' })

    expect(s.threads[1].items.map((m) => m.id)).toEqual([1, -1])
  })
})

describe('модерация в редьюсере', () => {
  it('удалённое сообщение стирается в ленте и в превью списка', () => {
    let s = loadingState()
    s = chatReducer(s, { type: 'thread/loaded', id: 1, messages: [msg(7)], hasMore: false, mode: 'replace' })
    s = chatReducer(s, { type: 'message/received', message: msg(7), myId: 1 })
    s = chatReducer(s, { type: 'message/deleted', conversationId: 1, messageId: 7 })
    expect(s.threads[1].items[0]).toMatchObject({ deleted: true, body: '' })
    expect(s.conversations[0].lastMessage).toMatchObject({ deleted: true, body: '' })
  })

  it('удалённый чат пропадает из списка', () => {
    let s = loadingState()
    s = chatReducer(s, { type: 'conversation/removed', conversationId: 1 })
    expect(s.conversations).toHaveLength(0)
    expect(s.threads[1]).toBeUndefined()
  })
})

describe('реакции', () => {
  it('обновляют только нужное сообщение', () => {
    let s = loadingState()
    s = chatReducer(s, { type: 'thread/loaded', id: 1, messages: [msg(1), msg(2)], hasMore: false, mode: 'replace' })
    s = chatReducer(s, { type: 'message/reactions', conversationId: 1, messageId: 2, reactions: [{ emoji: '🎲', userIds: [5] }] })
    expect(s.threads[1].items[0].reactions).toBeUndefined()
    expect(s.threads[1].items[1].reactions).toEqual([{ emoji: '🎲', userIds: [5] }])
  })
})
