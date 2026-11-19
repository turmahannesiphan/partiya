import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { io, type Socket } from 'socket.io-client'
import { ApiError, authApi, chatApi } from '../api'
import type { Message, ReactionGroup, ReplyPreview } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { uuid } from '../lib/uuid'
import { clearDrafts } from './components/Composer'
import { chatReducer, initialState, type ChatMessage, type ChatState } from './reducer'

const SEND_TIMEOUT = 10_000
const TYPING_THROTTLE = 2_000

type SendAck = { ok: true; message: Message } | { ok: false; error: string }

type ChatApi = {
  state: ChatState
  myId: number
  totalUnread: number
  setActive: (id: number | null) => void
  loadConversations: () => Promise<void>
  openThread: (id: number) => Promise<void>
  loadOlder: (id: number) => Promise<void>
  sendMessage: (conversationId: number, body: string, replyTo?: ReplyPreview | null) => void
  react: (conversationId: number, messageId: number, emoji: string) => void
  retry: (message: ChatMessage) => void
  markRead: (conversationId: number, upTo?: number) => void
  sendTyping: (conversationId: number) => void
  setMemberReads: (conversationId: number, reads: Record<number, number>) => void
  // модератор удалил сообщение в чате, где не состоит, — событие из сокета к нему не придёт
  markDeleted: (conversationId: number, messageId: number) => void
}

const ChatContext = createContext<ChatApi | null>(null)

let tempId = 0

export function ChatProvider({ children }: { children: ReactNode }) {
  const { user, setUser } = useAuth()
  // navigate в react-router пересоздаётся при каждой смене адреса — держим в ref, иначе сокет переподключался бы на каждом переходе
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  const myId = user!.id
  const myName = user!.username

  const [state, dispatch] = useReducer(chatReducer, initialState)
  const stateRef = useRef(state)
  stateRef.current = state

  const socketRef = useRef<Socket | null>(null)
  const activeRef = useRef<number | null>(null)
  const lastTypingRef = useRef<Record<number, number>>({})
  const conversationsReq = useRef<Promise<void> | null>(null)

  const loadConversations = useCallback(() => {
    // несколько событий подряд могут попросить список — делаем один запрос
    if (!conversationsReq.current) {
      conversationsReq.current = chatApi
        .list()
        .then(({ conversations }) => {
          dispatch({ type: 'conversations/loaded', conversations })
          const peers = conversations.flatMap((c) => (c.peer ? [c.peer.id] : []))
          if (peers.length && socketRef.current?.connected) {
            socketRef.current.emit('presence:get', peers, (res: { ok: boolean; online: number[] }) => {
              if (res.ok) dispatch({ type: 'presence/bulk', online: res.online, checked: peers })
            })
          }
        })
        .catch((err) => console.error('не удалось загрузить чаты', err))
        .finally(() => {
          conversationsReq.current = null
        })
    }
    return conversationsReq.current
  }, [])

  const emitSend = useCallback((msg: ChatMessage) => {
    const socket = socketRef.current
    // офлайн — оставляем в статусе sending, уйдёт после переподключения
    if (!socket?.connected || !msg.clientId) return

    const clientId = msg.clientId
    socket
      .timeout(SEND_TIMEOUT)
      .emit('message:send', { conversationId: msg.conversationId, body: msg.body, clientId, replyToId: msg.replyTo?.id ?? null }, (err: Error | null, res: SendAck) => {
        if (err) {
          dispatch({ type: 'message/status', conversationId: msg.conversationId, clientId, status: 'failed', error: 'Сервер не ответил' })
        } else if (!res.ok) {
          dispatch({ type: 'message/status', conversationId: msg.conversationId, clientId, status: 'failed', error: res.error })
        } else {
          dispatch({ type: 'message/received', message: res.message, myId })
        }
      })
  }, [myId])

  // upTo — когда точно знаем id (только что пришло сообщение), а stateRef ещё старый
  const markRead = useCallback((conversationId: number, upTo = 0) => {
    const s = stateRef.current
    const conv = s.conversations.find((c) => c.id === conversationId)
    const items = s.threads[conversationId]?.items ?? []
    const lastReal = [...items].reverse().find((m) => m.id > 0)
    const lastId = Math.max(upTo, lastReal?.id ?? 0, conv?.lastMessage?.id ?? 0)
    if (!conv || lastId === 0 || lastId <= conv.lastReadMessageId) return

    dispatch({ type: 'read/local', conversationId, messageId: lastId })
    socketRef.current?.emit('conversation:read', { conversationId, messageId: lastId })
  }, [])

  // догружаем то, что могли пропустить, пока не было связи
  const catchUp = useCallback(async () => {
    const threads = stateRef.current.threads
    await Promise.all(
      Object.entries(threads)
        .filter(([, t]) => t.loaded)
        .map(async ([key, t]) => {
          const id = Number(key)
          const lastReal = [...t.items].reverse().find((m) => m.id > 0)
          let after = lastReal?.id ?? 0
          // за долгий офлайн может набежать много — идём страницами
          for (let page = 0; page < 10; page++) {
            const res = await chatApi.messages(id, { after, limit: 100 })
            dispatch({ type: 'thread/loaded', id, messages: res.messages, mode: 'append' })
            if (!res.hasMore || res.messages.length === 0) break
            after = res.messages[res.messages.length - 1].id
          }
        }),
    ).catch((err) => console.error('catch-up failed', err))
  }, [])

  useEffect(() => {
    // forceNew: без него io() отдаёт закешированный сокет, который мы уже
    // отключили в cleanup (StrictMode, перелогин) — и он больше не коннектится
    const socket = io({ withCredentials: true, forceNew: true })
    socketRef.current = socket

    socket.on('ready', async () => {
      dispatch({ type: 'connected', value: true })
      await Promise.all([loadConversations(), catchUp()])

      for (const thread of Object.values(stateRef.current.threads)) {
        for (const m of thread.items) if (m.status === 'sending') emitSend(m)
      }
      if (activeRef.current && document.visibilityState === 'visible') markRead(activeRef.current)
    })

    socket.on('disconnect', (reason) => {
      dispatch({ type: 'connected', value: false })
      // Сервер сам разорвал соединение (выход на другом устройстве, блокировка).
      // Сам socket.io в этом случае не переподключается — проверяем сессию
      if (reason === 'io server disconnect') {
        authApi
          .me()
          .then(() => socket.connect())
          .catch((err) => {
            if (err instanceof ApiError && err.status === 401) setUser(null)
            else socket.connect()
          })
      }
    })

    socket.on('connect_error', (err) => {
      dispatch({ type: 'connected', value: false })
      // сессия протухла или нас разлогинили на другом устройстве
      if (err.message === 'unauthorized') {
        socket.disconnect()
        setUser(null)
      }
    })

    socket.on('message:new', (message: Message) => {
      dispatch({ type: 'message/received', message, myId })
      // сервер сам двигает отправителю lastRead до его сообщения — отражаем это и у нас, чтобы ✓✓ не опаздывали
      if (message.sender && message.sender.id !== myId) {
        dispatch({ type: 'read/remote', conversationId: message.conversationId, userId: message.sender.id, messageId: message.id })
      }

      const known = stateRef.current.conversations.some((c) => c.id === message.conversationId)
      if (!known) loadConversations()

      if (message.conversationId === activeRef.current && document.visibilityState === 'visible') {
        markRead(message.conversationId, message.id)
      }
    })

    socket.on('message:reactions', (e: { conversationId: number; messageId: number; reactions: ReactionGroup[] }) => {
      dispatch({ type: 'message/reactions', ...e })
    })

    socket.on('conversation:read', (e: { conversationId: number; userId: number; messageId: number }) => {
      // свои прочтения с другой вкладки — просто гасим счётчик
      if (e.userId === myId) dispatch({ type: 'read/local', conversationId: e.conversationId, messageId: e.messageId })
      else dispatch({ type: 'read/remote', ...e })
    })

    socket.on('typing', (e: { conversationId: number; userId: number; username: string }) => {
      if (e.userId !== myId) dispatch({ type: 'typing', ...e })
    })

    socket.on('presence', (e: { userId: number; online: boolean }) => dispatch({ type: 'presence', ...e }))

    socket.on('message:deleted', (e: { conversationId: number; messageId: number }) => dispatch({ type: 'message/deleted', ...e }))

    // игру или группу удалила модерация
    socket.on('conversation:removed', (e: { conversationId: number }) => {
      dispatch({ type: 'conversation/removed', conversationId: e.conversationId })
      if (activeRef.current === e.conversationId) navigateRef.current('/chats', { replace: true })
    })

    const typingTimer = setInterval(() => {
      const now = Date.now()
      const hasExpired = Object.values(stateRef.current.typing).some((users) => Object.values(users).some((t) => t.until <= now))
      if (hasExpired) dispatch({ type: 'typing/expire', now })
    }, 1000)

    const onVisible = () => {
      if (document.visibilityState === 'visible' && activeRef.current) markRead(activeRef.current)
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      clearInterval(typingTimer)
      document.removeEventListener('visibilitychange', onVisible)
      socket.removeAllListeners()
      socket.disconnect()
      socketRef.current = null
    }
  }, [myId, setUser, loadConversations, catchUp, emitSend, markRead])

  const openThread = useCallback(async (id: number) => {
    const thread = stateRef.current.threads[id]
    if (thread?.loaded || thread?.loading) return
    dispatch({ type: 'thread/loading', id })
    try {
      const res = await chatApi.messages(id)
      dispatch({ type: 'thread/loaded', id, messages: res.messages, hasMore: res.hasMore, mode: 'replace' })
    } catch (err) {
      dispatch({ type: 'thread/error', id })
      throw err
    }
  }, [])

  const loadOlder = useCallback(async (id: number) => {
    const thread = stateRef.current.threads[id]
    if (!thread || thread.loading || !thread.hasMore) return
    const oldest = thread.items.find((m) => m.id > 0)
    if (!oldest) return

    dispatch({ type: 'thread/loading', id })
    try {
      const res = await chatApi.messages(id, { before: oldest.id })
      dispatch({ type: 'thread/loaded', id, messages: res.messages, hasMore: res.hasMore, mode: 'prepend' })
    } catch (err) {
      console.error(err)
      dispatch({ type: 'thread/error', id })
    }
  }, [])

  const sendMessage = useCallback((conversationId: number, body: string, replyTo: ReplyPreview | null = null) => {
    const message: ChatMessage = {
      id: -++tempId,
      conversationId,
      body,
      kind: 'text',
      clientId: uuid(),
      createdAt: new Date().toISOString(),
      sender: { id: myId, username: myName },
      replyTo,
      reactions: [],
      status: 'sending',
    }
    dispatch({ type: 'message/pending', message })
    lastTypingRef.current[conversationId] = 0
    emitSend(message)
  }, [myId, myName, emitSend])

  const react = useCallback((conversationId: number, messageId: number, emoji: string) => {
    socketRef.current?.timeout(SEND_TIMEOUT).emit('message:react', { messageId, emoji }, (err: Error | null, res: { ok: boolean; reactions?: ReactionGroup[] }) => {
      if (!err && res.ok && res.reactions) dispatch({ type: 'message/reactions', conversationId, messageId, reactions: res.reactions })
    })
  }, [])

  const retry = useCallback((message: ChatMessage) => {
    if (!message.clientId) return
    dispatch({ type: 'message/status', conversationId: message.conversationId, clientId: message.clientId, status: 'sending' })
    emitSend(message)
  }, [emitSend])

  const sendTyping = useCallback((conversationId: number) => {
    const now = Date.now()
    if (now - (lastTypingRef.current[conversationId] ?? 0) < TYPING_THROTTLE) return
    lastTypingRef.current[conversationId] = now
    socketRef.current?.emit('typing', { conversationId })
  }, [])

  const setActive = useCallback((id: number | null) => {
    activeRef.current = id
  }, [])

  const setMemberReads = useCallback((conversationId: number, reads: Record<number, number>) => {
    dispatch({ type: 'read/members', conversationId, reads })
  }, [])

  // провайдер живёт, пока пользователь залогинен: размонтирование = выход
  useEffect(() => clearDrafts, [])

  const markDeleted = useCallback((conversationId: number, messageId: number) => {
    dispatch({ type: 'message/deleted', conversationId, messageId })
  }, [])

  const totalUnread = useMemo(() => state.conversations.reduce((sum, c) => sum + c.unread, 0), [state.conversations])

  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) Партия` : 'Партия'
  }, [totalUnread])

  const value = useMemo<ChatApi>(
    () => ({
      state, myId, totalUnread, setActive, loadConversations, openThread, loadOlder,
      sendMessage, react, retry, markRead, sendTyping, setMemberReads, markDeleted,
    }),
    [state, myId, totalUnread, setActive, loadConversations, openThread, loadOlder, sendMessage, react, retry, markRead, sendTyping, setMemberReads, markDeleted],
  )

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
}

export function useChat() {
  const ctx = useContext(ChatContext)
  if (!ctx) throw new Error('useChat вне ChatProvider')
  return ctx
}
