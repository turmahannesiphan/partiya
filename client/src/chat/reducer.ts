import type { ConversationSummary, Message, ReactionGroup } from '../api/types'

export type MessageStatus = 'sending' | 'failed'

// Неотправленные сообщения живут с отрицательным временным id,
// пока сервер не вернёт настоящий. Связываем их по clientId.
export type ChatMessage = Message & { status?: MessageStatus; error?: string }

export type Thread = {
  items: ChatMessage[]
  hasMore: boolean
  loading: boolean
  loaded: boolean
}

export type ChatState = {
  conversations: ConversationSummary[]
  conversationsLoaded: boolean
  threads: Record<number, Thread>
  typing: Record<number, Record<number, { username: string; until: number }>>
  online: Record<number, boolean>
  // conversationId -> userId -> последний прочитанный id
  reads: Record<number, Record<number, number>>
  connected: boolean
}

export const initialState: ChatState = {
  conversations: [],
  conversationsLoaded: false,
  threads: {},
  typing: {},
  online: {},
  reads: {},
  connected: false,
}

export type ChatAction =
  | { type: 'connected'; value: boolean }
  | { type: 'conversations/loaded'; conversations: ConversationSummary[] }
  | { type: 'thread/loading'; id: number }
  | { type: 'thread/loaded'; id: number; messages: Message[]; hasMore?: boolean; mode: 'replace' | 'prepend' | 'append' }
  | { type: 'thread/error'; id: number }
  | { type: 'message/pending'; message: ChatMessage }
  | { type: 'message/status'; conversationId: number; clientId: string; status: MessageStatus; error?: string }
  | { type: 'message/received'; message: Message; myId: number }
  | { type: 'read/local'; conversationId: number; messageId: number }
  | { type: 'read/remote'; conversationId: number; userId: number; messageId: number }
  | { type: 'read/members'; conversationId: number; reads: Record<number, number> }
  | { type: 'typing'; conversationId: number; userId: number; username: string }
  | { type: 'typing/stop'; conversationId: number; userId: number }
  | { type: 'typing/expire'; now: number }
  | { type: 'presence'; userId: number; online: boolean }
  | { type: 'presence/bulk'; online: number[]; checked: number[] }
  | { type: 'message/deleted'; conversationId: number; messageId: number }
  | { type: 'conversation/removed'; conversationId: number }
  | { type: 'message/reactions'; conversationId: number; messageId: number; reactions: ReactionGroup[] }

const emptyThread: Thread = { items: [], hasMore: true, loading: false, loaded: false }

export function mergeMessages(current: ChatMessage[], incoming: Message[]): ChatMessage[] {
  const incomingClientIds = new Set(incoming.map((m) => m.clientId).filter(Boolean))
  const byId = new Map<number, ChatMessage>()
  const pending: ChatMessage[] = []

  for (const m of current) {
    if (m.id < 0) {
      if (!incomingClientIds.has(m.clientId)) pending.push(m)
    } else {
      byId.set(m.id, m)
    }
  }
  for (const m of incoming) byId.set(m.id, m)

  const confirmed = [...byId.values()].sort((a, b) => a.id - b.id)
  return [...confirmed, ...pending]
}

function updateConversation(state: ChatState, id: number, fn: (c: ConversationSummary) => ConversationSummary) {
  return state.conversations.map((c) => (c.id === id ? fn(c) : c))
}

function sortConversations(list: ConversationSummary[]) {
  return [...list].sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime())
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'connected':
      return { ...state, connected: action.value }

    case 'conversations/loaded':
      return { ...state, conversations: action.conversations, conversationsLoaded: true }

    case 'thread/loading': {
      const thread = state.threads[action.id] ?? emptyThread
      return { ...state, threads: { ...state.threads, [action.id]: { ...thread, loading: true } } }
    }

    case 'thread/error': {
      const thread = state.threads[action.id] ?? emptyThread
      return { ...state, threads: { ...state.threads, [action.id]: { ...thread, loading: false } } }
    }

    case 'thread/loaded': {
      const thread = state.threads[action.id] ?? emptyThread
      // Даже при первой загрузке сливаем, а не заменяем: пока шёл запрос, в ленту
      // могли прийти сообщения через сокет (своё подтверждённое или чужое) — их
      // в ответе ещё нет, и выкинуть их значит потерять до перезагрузки
      const items = mergeMessages(thread.items, action.messages)
      // hasMore относится только к истории вверх, при догрузке "after" его не трогаем
      const hasMore = action.mode === 'append' ? thread.hasMore : (action.hasMore ?? thread.hasMore)
      return {
        ...state,
        threads: { ...state.threads, [action.id]: { items, hasMore, loading: false, loaded: true } },
      }
    }

    case 'message/pending': {
      const id = action.message.conversationId
      const thread = state.threads[id] ?? { ...emptyThread, loaded: true }
      return {
        ...state,
        threads: { ...state.threads, [id]: { ...thread, items: [...thread.items, action.message] } },
      }
    }

    case 'message/status': {
      const thread = state.threads[action.conversationId]
      if (!thread) return state
      const items = thread.items.map((m) =>
        m.id < 0 && m.clientId === action.clientId ? { ...m, status: action.status, error: action.error } : m,
      )
      return { ...state, threads: { ...state.threads, [action.conversationId]: { ...thread, items } } }
    }

    case 'message/received': {
      const { message, myId } = action
      const cid = message.conversationId
      const thread = state.threads[cid]
      const alreadyHave = thread?.items.some((m) => m.id === message.id)

      const threads = thread
        ? { ...state.threads, [cid]: { ...thread, items: mergeMessages(thread.items, [message]) } }
        : state.threads

      const mine = message.sender?.id === myId
      const conversations = sortConversations(
        updateConversation(state, cid, (c) => ({
          ...c,
          lastMessage: !c.lastMessage || c.lastMessage.id <= message.id ? message : c.lastMessage,
          lastMessageAt: message.createdAt > c.lastMessageAt ? message.createdAt : c.lastMessageAt,
          unread: !alreadyHave && !mine && message.kind === 'text' && message.id > c.lastReadMessageId ? c.unread + 1 : c.unread,
          lastReadMessageId: mine ? Math.max(c.lastReadMessageId, message.id) : c.lastReadMessageId,
        })),
      )

      // пришло сообщение — значит, автор уже не печатает
      let typing = state.typing
      if (message.sender && state.typing[cid]?.[message.sender.id]) {
        const { [message.sender.id]: _removed, ...rest } = state.typing[cid]
        typing = { ...state.typing, [cid]: rest }
      }

      return { ...state, threads, conversations, typing }
    }

    case 'read/local':
      return {
        ...state,
        conversations: updateConversation(state, action.conversationId, (c) =>
          action.messageId >= c.lastReadMessageId ? { ...c, unread: 0, lastReadMessageId: action.messageId } : c,
        ),
      }

    case 'read/remote': {
      const current = state.reads[action.conversationId] ?? {}
      if ((current[action.userId] ?? 0) >= action.messageId) return state
      return {
        ...state,
        reads: { ...state.reads, [action.conversationId]: { ...current, [action.userId]: action.messageId } },
      }
    }

    case 'read/members':
      return { ...state, reads: { ...state.reads, [action.conversationId]: action.reads } }

    case 'typing': {
      const current = state.typing[action.conversationId] ?? {}
      return {
        ...state,
        typing: {
          ...state.typing,
          [action.conversationId]: { ...current, [action.userId]: { username: action.username, until: Date.now() + 4000 } },
        },
      }
    }

    case 'typing/stop': {
      const current = state.typing[action.conversationId]
      if (!current?.[action.userId]) return state
      const { [action.userId]: _removed, ...rest } = current
      return { ...state, typing: { ...state.typing, [action.conversationId]: rest } }
    }

    case 'typing/expire': {
      const typing: ChatState['typing'] = {}
      for (const [cid, users] of Object.entries(state.typing)) {
        typing[Number(cid)] = Object.fromEntries(Object.entries(users).filter(([, t]) => t.until > action.now))
      }
      return { ...state, typing }
    }

    case 'presence':
      return { ...state, online: { ...state.online, [action.userId]: action.online } }

    case 'message/deleted': {
      const erase = (m: ChatMessage): ChatMessage => (m.id === action.messageId ? { ...m, body: '', deleted: true } : m)
      const thread = state.threads[action.conversationId]
      return {
        ...state,
        threads: thread ? { ...state.threads, [action.conversationId]: { ...thread, items: thread.items.map(erase) } } : state.threads,
        conversations: updateConversation(state, action.conversationId, (c) =>
          c.lastMessage ? { ...c, lastMessage: erase(c.lastMessage) } : c,
        ),
      }
    }

    case 'message/reactions': {
      const thread = state.threads[action.conversationId]
      if (!thread) return state
      const items = thread.items.map((m) => (m.id === action.messageId ? { ...m, reactions: action.reactions } : m))
      return { ...state, threads: { ...state.threads, [action.conversationId]: { ...thread, items } } }
    }

    case 'conversation/removed': {
      const { [action.conversationId]: _thread, ...threads } = state.threads
      return {
        ...state,
        threads,
        conversations: state.conversations.filter((c) => c.id !== action.conversationId),
      }
    }

    case 'presence/bulk': {
      const online = { ...state.online }
      for (const id of action.checked) online[id] = false
      for (const id of action.online) online[id] = true
      return { ...state, online }
    }
  }
}
