import { type FormEvent,useState } from 'react'

import { reportsApi } from '../api'
import { errorText } from '../lib/errors'
import { Field } from './Field'
import { Modal } from './Modal'

type Props = {
  target: { messageId: number } | { userId: number }
  // кого или что видит модератор: «сообщение от …», «игрока …»
  subject: string
  onClose: () => void
}

export function ReportModal({ target, subject, onClose }: Props) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (reason.trim().length < 3) {
      setError('Опиши в паре слов, что не так')
      return
    }
    setBusy(true)
    setError('')
    try {
      await reportsApi.create({ ...target, reason })
      setSent(true)
    } catch (err) {
      setError(errorText(err, 'Не получилось отправить'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Жалоба" onClose={onClose}>
      {sent ? (
        <div className="form">
          <p>Спасибо, модераторы посмотрят. Если человек тебе неприятен, его можно ещё и заблокировать.</p>
          <button className="btn btn-primary btn-block" onClick={onClose}>
            Готово
          </button>
        </div>
      ) : (
        <form className="form" onSubmit={submit} noValidate>
          <p className="muted">Жалоба на {subject}. Модераторы увидят текст жалобы и твой ник.</p>
          <Field label="Что случилось" error={error}>
            <textarea
              className="input"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              placeholder="Спам, оскорбления, мошенничество…"
            />
          </Field>
          <button className="btn btn-primary btn-block" disabled={busy}>
            {busy ? 'Отправляем…' : 'Отправить жалобу'}
          </button>
        </form>
      )}
    </Modal>
  )
}
