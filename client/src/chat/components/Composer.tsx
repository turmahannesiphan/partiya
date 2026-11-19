import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ReplyPreview } from '../../api/types'

const MAX = 2000

type Props = {
  conversationId: number
  onSend: (body: string) => void
  onTyping: () => void
  replyTo?: ReplyPreview | null
  onCancelReply?: () => void
}

// как на сервере: эмодзи считаем одним символом, а не двумя UTF-16
const charCount = (text: string) => [...text].length

// Черновики переживают переключение между чатами
const drafts = new Map<number, string>()

// при выходе из аккаунта — иначе следующий в этой вкладке увидит чужие черновики
export function clearDrafts() {
  drafts.clear()
}

// На телефоне автофокус сразу открывает клавиатуру и закрывает пол-экрана
const canAutofocus = () => window.matchMedia('(pointer: fine)').matches

export function Composer({ conversationId, onSend, onTyping, replyTo, onCancelReply }: Props) {
  const [text, setText] = useState(() => drafts.get(conversationId) ?? '')
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    setText(drafts.get(conversationId) ?? '')
    if (canAutofocus()) ref.current?.focus()
  }, [conversationId])

  useEffect(() => {
    drafts.set(conversationId, text)
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [text, conversationId])

  const submit = () => {
    const body = text.trim()
    if (!body || charCount(body) > MAX) return
    onSend(body)
    setText('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter — отправить, Shift+Enter — перенос; во время ввода IME не трогаем
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
    if (e.key === 'Escape' && replyTo) onCancelReply?.()
  }

  useEffect(() => {
    if (replyTo) ref.current?.focus()
  }, [replyTo])

  const length = charCount(text)
  const tooLong = length > MAX

  return (
    <>
      {replyTo && (
        <div className="composer-reply">
          <div>
            <span className="msg-quote-author">Ответ {replyTo.sender?.username ?? ''}</span>
            <span className="msg-quote-text">{replyTo.body}</span>
          </div>
          <button type="button" className="icon-btn" onClick={onCancelReply} aria-label="Отменить ответ">
            ×
          </button>
        </div>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder="Сообщение…"
          onChange={(e) => {
            setText(e.target.value)
            if (e.target.value) onTyping()
          }}
          onKeyDown={onKeyDown}
          aria-label="Текст сообщения"
        />
        {length > MAX - 200 && <span className={`composer-count ${tooLong ? 'over' : ''}`}>{MAX - length}</span>}
        <button className="btn btn-primary composer-send" disabled={!text.trim() || tooLong} aria-label="Отправить">
          ➤
        </button>
      </form>
    </>
  )
}
