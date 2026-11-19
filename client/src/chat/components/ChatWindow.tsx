import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { adminApi, ApiError, chatApi, usersApi } from '../../api'
import { useAuth } from '../../auth/AuthContext'
import { isStaff } from '../../lib/roles'
import type { ConversationDetail, ReplyPreview } from '../../api/types'
import { ReportModal } from '../../components/ReportModal'
import { ShareButton } from '../../components/ShareButton'
import type { ChatMessage } from '../reducer'
import { Avatar } from '../../components/Avatar'
import { LevelBadge } from '../../components/Level'
import { formatGameDate, plural } from '../../lib/format'
import { useChat } from '../ChatContext'
import { Composer } from './Composer'
import { MessageList } from './MessageList'

export function ChatWindow({ conversationId }: { conversationId: number }) {
  const chat = useChat()
  const { user } = useAuth()
  const [modError, setModError] = useState('')
  const { state, myId, setActive, openThread, markRead, setMemberReads, loadOlder, retry, markDeleted, react } = chat
  const [detail, setDetail] = useState<ConversationDetail | null>(null)
  const [error, setError] = useState('')
  const [showMembers, setShowMembers] = useState(false)
  const [replyTo, setReplyTo] = useState<ReplyPreview | null>(null)
  const [reporting, setReporting] = useState<ChatMessage | null>(null)

  useEffect(() => {
    setActive(conversationId)
    setDetail(null)
    setError('')
    setShowMembers(false)
    setModError('')
    setReplyTo(null)
    // при быстром переключении ответ от прошлого чата может прийти позже — его игнорируем
    let stale = false
    const fail = (err: unknown) => {
      if (!stale) setError(err instanceof ApiError ? err.message : 'Не удалось открыть чат')
    }

    openThread(conversationId).catch(fail)
    chatApi
      .get(conversationId)
      .then(({ conversation }) => {
        if (stale) return
        setDetail(conversation)
        const reads: Record<number, number> = {}
        for (const m of conversation.members) if (m.id !== myId) reads[m.id] = m.lastReadMessageId
        setMemberReads(conversationId, reads)
      })
      .catch(fail)

    return () => {
      stale = true
      setActive(null)
    }
  }, [conversationId, myId, setActive, openThread, setMemberReads])

  const onLoadOlder = useCallback(() => loadOlder(conversationId), [loadOlder, conversationId])

  const onDelete = useCallback(async (m: ChatMessage) => {
    if (!window.confirm(`Удалить сообщение ${m.sender?.username ?? ''}? Текст будет стёрт у всех.`)) return
    setModError('')
    try {
      await adminApi.deleteMessage(m.id)
      markDeleted(m.conversationId, m.id)
    } catch (err) {
      setModError(err instanceof ApiError ? err.message : 'Не удалось удалить')
    }
  }, [markDeleted])

  const onReply = useCallback((m: ChatMessage) => {
    setReplyTo({ id: m.id, body: m.body, deleted: false, sender: m.sender ? { username: m.sender.username } : null })
  }, [])
  const onReact = useCallback((m: ChatMessage, emoji: string) => react(m.conversationId, m.id, emoji), [react])

  const thread = state.threads[conversationId]
  const lastItemId = thread?.items[thread.items.length - 1]?.id

  useEffect(() => {
    if (thread?.loaded && document.visibilityState === 'visible') markRead(conversationId)
  }, [conversationId, thread?.loaded, lastItemId, markRead])

  if (error) return <div className="chat-empty">{error}</div>

  const summary = state.conversations.find((c) => c.id === conversationId)
  const type = detail?.type ?? summary?.type
  const title = detail?.title ?? summary?.title ?? ''
  const peer = summary?.peer
  const reads = state.reads[conversationId] ?? {}
  const readUpTo = Math.max(0, ...Object.values(reads))
  const typing = Object.values(state.typing[conversationId] ?? {})

  // личные переписки модерация не трогает
  const canModerate = isStaff(user?.role) && type !== undefined && type !== 'direct'
  // модератор открыл чат, в котором не состоит: читать можно, писать нельзя
  const watching = detail ? !detail.isMember : false
  const block = detail?.block ?? null
  const canWrite = !!detail && detail.isMember && !block

  const toggleBlock = async () => {
    if (!peer || !detail) return
    if (!block && !window.confirm(`Заблокировать ${peer.username}? Писать тебе и находить тебя в поиске будет нельзя.`)) return
    setModError('')
    try {
      await (block === 'me' ? usersApi.unblock(peer.id) : usersApi.block(peer.id))
      setDetail({ ...detail, block: block === 'me' ? null : 'me' })
    } catch (err) {
      setModError(err instanceof ApiError ? err.message : 'Не получилось')
    }
  }

  let subtitle = ''
  if (type === 'direct' && peer) subtitle = state.online[peer.id] ? 'в сети' : 'не в сети'
  else if (detail?.game) subtitle = `${formatGameDate(detail.game.startsAt)} · ${detail.members.length}/${detail.game.maxPlayers} игроков`
  else if (detail) subtitle = `${detail.members.length} ${plural(detail.members.length, 'участник', 'участника', 'участников')}`

  return (
    <section className="chat">
      <header className="chat-head">
        <Link to="/chats" className="icon-btn chat-back" aria-label="Назад к чатам">
          ←
        </Link>
        <Avatar name={title || '?'} size={40} userId={peer?.id} online={peer ? state.online[peer.id] : undefined} />
        <div className="chat-head-text">
          {peer ? <Link to={`/people/${peer.username}`} className="chat-head-link"><strong>{title}</strong></Link> : <strong>{title}</strong>}
          <span className={typing.length ? 'chat-typing' : ''}>
            {typing.length ? typingText(typing.map((t) => t.username)) : subtitle}
          </span>
        </div>
        {detail && peer && block !== 'peer' && !watching && (
          <button className="btn btn-ghost btn-sm" onClick={toggleBlock}>
            {block === 'me' ? 'Разблокировать' : 'Заблокировать'}
          </button>
        )}
        {detail?.group && <ShareButton path={`/groups/${detail.group.id}`} className="btn btn-ghost btn-sm chat-head-share" />}
        {detail?.game && <ShareButton path={`/games/${detail.game.id}`} className="btn btn-ghost btn-sm chat-head-share" />}
        {detail && type !== 'direct' && (
          <button className="btn btn-ghost btn-sm" onClick={() => setShowMembers((v) => !v)}>
            Участники
          </button>
        )}
      </header>

      <div className="chat-body">
        {thread ? (
          <MessageList
            key={conversationId}
            thread={thread}
            myId={myId}
            isGroup={type !== 'direct'}
            readUpTo={readUpTo}
            onLoadOlder={onLoadOlder}
            onRetry={retry}
            onDelete={canModerate ? onDelete : undefined}
            onReply={canWrite ? onReply : undefined}
            onReact={canWrite ? onReact : undefined}
            onReport={detail?.isMember ? setReporting : undefined}
          />
        ) : (
          <div className="messages-loading">Загружаем…</div>
        )}

        {showMembers && detail && (
          <aside className="members">
            <h3>Участники</h3>
            <ul>
              {detail.members.map((m) => (
                <li key={m.id}>
                  <Avatar name={m.username} size={30} userId={m.id} online={state.online[m.id]} />
                  {m.id === myId ? <span>{m.username}</span> : <Link to={`/people/${m.username}`}>{m.username}</Link>}
                  <LevelBadge level={m.level} />
                  {m.role === 'owner' && <span className="tag">орг.</span>}
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>

      {modError && <div className="form-error chat-mod-error">{modError}</div>}
      {watching ? (
        <div className="chat-watching">Ты смотришь этот чат как модератор — писать в него нельзя</div>
      ) : block ? (
        <div className="chat-watching">
          {block === 'me' ? 'Этот игрок у тебя в блоке и не может тебе писать' : 'Игрок ограничил личные сообщения'}
        </div>
      ) : (
        <Composer
          conversationId={conversationId}
          onSend={(body) => {
            chat.sendMessage(conversationId, body, replyTo)
            setReplyTo(null)
          }}
          onTyping={() => chat.sendTyping(conversationId)}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
        />
      )}
      {reporting && (
        <ReportModal
          target={{ messageId: reporting.id }}
          subject={`сообщение от ${reporting.sender?.username ?? 'игрока'}`}
          onClose={() => setReporting(null)}
        />
      )}
    </section>
  )
}

function typingText(names: string[]) {
  if (names.length === 1) return `${names[0]} печатает…`
  if (names.length === 2) return `${names[0]} и ${names[1]} печатают…`
  return `${names.length} ${plural(names.length, 'человек', 'человека', 'человек')} печатают…`
}
