import { useState } from 'react'
import { Link, NavLink } from 'react-router-dom'

import type { ConversationSummary } from '../../api/types'
import { Avatar } from '../../components/Avatar'
import { formatShort } from '../../lib/format'
import { useChat } from '../ChatContext'

const TYPE_LABEL = { direct: '', group: 'Группа', game: 'Игра' }

function preview(c: ConversationSummary, myId: number) {
  const m = c.lastMessage
  if (!m) return c.type === 'direct' ? 'Сообщений пока нет' : 'Сообщений пока нет'
  if (m.kind === 'system') return m.body
  if (m.deleted) return 'Сообщение удалено'
  const prefix = m.sender?.id === myId ? 'Вы: ' : c.type !== 'direct' && m.sender ? `${m.sender.username}: ` : ''
  return prefix + m.body
}

export function ConversationList() {
  const { state, myId } = useChat()
  const [q, setQ] = useState('')

  const list = state.conversations.filter((c) => c.title.toLowerCase().includes(q.trim().toLowerCase()))

  return (
    <div className="conv-list">
      <div className="conv-list-head">
        <h1>Чаты</h1>
        <input className="input input-sm" type="search" placeholder="Поиск" aria-label="Поиск по чатам" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {!state.conversationsLoaded && <div className="conv-empty">Загружаем…</div>}
      {state.conversationsLoaded && state.conversations.length === 0 && (
        <div className="conv-empty">
          Пока пусто. Запишись на <Link to="/games">игру</Link>, вступи в <Link to="/groups">группу</Link> или напиши{' '}
          <Link to="/people">игрокам</Link> — чаты появятся здесь.
        </div>
      )}

      <ul>
        {list.map((c) => {
          const typing = Object.values(state.typing[c.id] ?? {})
          return (
            <li key={c.id}>
              <NavLink to={`/chats/${c.id}`} className="conv-item">
                <Avatar name={c.title} size={46} userId={c.peer?.id} online={c.peer ? state.online[c.peer.id] : undefined} />
                <div className="conv-body">
                  <div className="conv-row">
                    <span className="conv-title">
                      <span className="conv-title-text">{c.title}</span>
                      {c.type !== 'direct' && <span className="conv-type">{TYPE_LABEL[c.type]}</span>}
                    </span>
                    {c.lastMessage && <span className="conv-time">{formatShort(c.lastMessage.createdAt)}</span>}
                  </div>
                  <div className="conv-row">
                    <span className={`conv-preview ${typing.length ? 'conv-typing' : ''}`}>
                      {typing.length ? `${typing[0].username} печатает…` : preview(c, myId)}
                    </span>
                    {c.unread > 0 && <span className="badge">{c.unread > 99 ? '99+' : c.unread}</span>}
                  </div>
                </div>
              </NavLink>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
