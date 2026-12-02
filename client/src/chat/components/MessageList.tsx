import { Fragment, memo, type ReactNode,useLayoutEffect, useMemo, useRef, useState } from 'react'

import { REACTIONS } from '../../api/types'
import { formatDay, formatTime } from '../../lib/format'
import type { ChatMessage, Thread } from '../reducer'

type Props = {
  thread: Thread
  myId: number
  isGroup: boolean
  // id последнего сообщения, прочитанного кем-то кроме меня
  readUpTo: number
  onLoadOlder: () => void
  onRetry: (m: ChatMessage) => void
  // модератор в чате группы или игры: может удалять сообщения
  onDelete?: (m: ChatMessage) => void
  // нет у модератора, который смотрит чужой чат, и в заблокированной личке
  onReply?: (m: ChatMessage) => void
  onReact?: (m: ChatMessage, emoji: string) => void
  onReport?: (m: ChatMessage) => void
}

const NEAR_BOTTOM = 120
const GROUP_GAP_MS = 5 * 60 * 1000

const URL_RE = /(https?:\/\/[^\s<]+)/g

// Ссылки делаем кликабельными только для http(s) — javascript: и прочее остаётся текстом
function renderBody(text: string) {
  const parts: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0
    if (start > last) parts.push(text.slice(last, start))
    parts.push(
      <a key={start} href={match[0]} target="_blank" rel="noopener noreferrer nofollow">
        {match[0]}
      </a>,
    )
    last = start + match[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

const keyOf = (m: ChatMessage) => m.clientId ?? String(m.id)

// memo: ChatContext меняется на каждое «печатает…» и смену онлайна,
// а лента зависит только от своих сообщений и отметки прочтения
export const MessageList = memo(function MessageList({
  thread,
  myId,
  isGroup,
  readUpTo,
  onLoadOlder,
  onRetry,
  onDelete,
  onReply,
  onReact,
  onReport,
}: Props) {
  const ref = useRef<HTMLDivElement>(null)
  // сообщение, у которого открыты действия (на телефоне — по тапу, на компьютере ещё и по наведению)
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [pickerKey, setPickerKey] = useState<string | null>(null)
  const nearBottom = useRef(true)
  const prev = useRef({ firstKey: '', lastKey: '', count: 0, scrollHeight: 0 })
  const [showJump, setShowJump] = useState(false)

  const items = thread.items
  // подпись дня считаем один раз на сообщение, а не дважды на каждом рендере
  const days = useMemo(() => items.map((m) => formatDay(m.createdAt)), [items])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const first = items[0]
    const last = items[items.length - 1]
    const firstKey = first ? keyOf(first) : ''
    const lastKey = last ? keyOf(last) : ''
    const p = prev.current

    if (p.count === 0 && items.length > 0) {
      el.scrollTop = el.scrollHeight
    } else if (firstKey !== p.firstKey && lastKey === p.lastKey) {
      // подгрузили историю сверху — держим позицию, чтобы не прыгало
      el.scrollTop += el.scrollHeight - p.scrollHeight
    } else if (lastKey !== p.lastKey) {
      if (nearBottom.current || last?.sender?.id === myId) {
        el.scrollTop = el.scrollHeight
        setShowJump(false)
      } else {
        setShowJump(true)
      }
    }

    prev.current = { firstKey, lastKey, count: items.length, scrollHeight: el.scrollHeight }
  }, [items, myId])

  const onScroll = () => {
    const el = ref.current
    if (!el) return
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM
    if (nearBottom.current) setShowJump(false)
    if (el.scrollTop < 200 && thread.hasMore && !thread.loading) onLoadOlder()
  }

  const scrollToMessage = (id: number) => {
    const el = ref.current?.querySelector(`[data-id="${id}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('msg-flash')
    setTimeout(() => el.classList.remove('msg-flash'), 1200)
  }

  const jumpDown = () => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: 'smooth' })
    setShowJump(false)
  }

  return (
    <div className="messages-wrap">
      <div className="messages" ref={ref} onScroll={onScroll} role="log" aria-live="polite" aria-label="Сообщения">
        {thread.loading && <div className="messages-loading">Загружаем историю…</div>}
        {!thread.hasMore && items.length > 0 && <div className="messages-start">Начало переписки</div>}
        {thread.loaded && items.length === 0 && <div className="messages-empty">Сообщений пока нет</div>}

        {items.map((m, i) => {
          const before = items[i - 1]
          const newDay = !before || days[i - 1] !== days[i]

          if (m.kind === 'system') {
            return (
              <Fragment key={keyOf(m)}>
                {newDay && <div className="day-sep">{days[i]}</div>}
                <div className="msg-system">{m.body}</div>
              </Fragment>
            )
          }

          const mine = m.sender?.id === myId
          const sameAuthor =
            !newDay &&
            before?.kind === 'text' &&
            before.sender?.id === m.sender?.id &&
            new Date(m.createdAt).getTime() - new Date(before.createdAt).getTime() < GROUP_GAP_MS

          const key = keyOf(m)
          const sent = m.id > 0 && !m.deleted
          const hasActions = sent && (onReply || onReact || (onReport && !mine) || onDelete)

          return (
            <Fragment key={key}>
              {newDay && <div className="day-sep">{days[i]}</div>}
              <div
                className={`msg ${mine ? 'msg-mine' : ''} ${sameAuthor ? 'msg-cont' : ''} ${activeKey === key ? 'msg-active' : ''}`}
                data-id={m.id > 0 ? m.id : undefined}
              >
                <div
                  className={`bubble ${m.status === 'failed' ? 'bubble-failed' : ''} ${m.deleted ? 'bubble-deleted' : ''}`}
                  onClick={(e) => {
                    if (!hasActions || (e.target as HTMLElement).closest('a, button')) return
                    setActiveKey((k) => (k === key ? null : key))
                    setPickerKey(null)
                  }}
                >
                  {isGroup && !mine && !sameAuthor && <div className="msg-author">{m.sender?.username}</div>}
                  {m.replyTo && (
                    <button type="button" className="msg-quote" onClick={() => scrollToMessage(m.replyTo!.id)}>
                      <span className="msg-quote-author">{m.replyTo.sender?.username ?? 'Сообщение'}</span>
                      <span className="msg-quote-text">{m.replyTo.deleted ? 'Сообщение удалено' : m.replyTo.body}</span>
                    </button>
                  )}
                  {m.deleted ? (
                    <span className="msg-text">Сообщение удалено модератором</span>
                  ) : (
                    <span className="msg-text">{renderBody(m.body)}</span>
                  )}
                  <span className="msg-meta">
                    {formatTime(m.createdAt)}
                    {mine && <Status m={m} read={m.id > 0 && m.id <= readUpTo} />}
                  </span>
                </div>
                {!!m.reactions?.length && (
                  <div className="reactions">
                    {m.reactions.map((r) => (
                      <button
                        key={r.emoji}
                        type="button"
                        className={`reaction ${r.userIds.includes(myId) ? 'reaction-mine' : ''}`}
                        disabled={!onReact || !sent}
                        onClick={() => onReact?.(m, r.emoji)}
                        aria-label={`${r.emoji} ${r.userIds.length}`}
                      >
                        {r.emoji} {r.userIds.length}
                      </button>
                    ))}
                  </div>
                )}
                {hasActions && (
                  <div className="msg-actions">
                    {onReply && (
                      <button type="button" onClick={() => { onReply(m); setActiveKey(null) }}>
                        Ответить
                      </button>
                    )}
                    {onReact && (
                      <button type="button" aria-expanded={pickerKey === key} onClick={() => setPickerKey((k) => (k === key ? null : key))}>
                        Реакция
                      </button>
                    )}
                    {onReport && !mine && (
                      <button type="button" onClick={() => { onReport(m); setActiveKey(null) }}>
                        Пожаловаться
                      </button>
                    )}
                    {onDelete && (
                      <button type="button" className="msg-delete" onClick={() => onDelete(m)} aria-label={`Удалить сообщение ${m.sender?.username ?? ''}`}>
                        Удалить
                      </button>
                    )}
                  </div>
                )}
                {pickerKey === key && onReact && (
                  <div className="reaction-picker" role="group" aria-label="Выбери реакцию">
                    {REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          onReact(m, emoji)
                          setPickerKey(null)
                          setActiveKey(null)
                        }}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
                {m.status === 'failed' && (
                  <button className="msg-retry" onClick={() => onRetry(m)}>
                    {m.error ?? 'Не отправлено'} · Повторить
                  </button>
                )}
              </div>
            </Fragment>
          )
        })}
      </div>

      {showJump && (
        <button className="jump-down" onClick={jumpDown}>
          Новые сообщения ↓
        </button>
      )}
    </div>
  )
})

function Status({ m, read }: { m: ChatMessage; read: boolean }) {
  if (m.status === 'sending') return <span className="msg-status" title="Отправляется">🕓</span>
  if (m.status === 'failed') return <span className="msg-status msg-status-failed" title="Не отправлено">!</span>
  return (
    <span className={`msg-status ${read ? 'msg-status-read' : ''}`} title={read ? 'Прочитано' : 'Доставлено'}>
      {read ? '✓✓' : '✓'}
    </span>
  )
}
