import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { adminApi } from '../../api'
import type { AdminReport } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { errorText } from '../../lib/errors'
import { formatShort } from '../../lib/format'
import { isAdmin } from '../../lib/roles'

export function ReportsTab() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [status, setStatus] = useState<'open' | 'resolved'>('open')
  const [items, setItems] = useState<AdminReport[] | null>(null)
  const [error, setError] = useState('')
  const [pendingId, setPendingId] = useState<number | null>(null)

  useEffect(() => {
    let stale = false
    setItems(null)
    adminApi
      .reports(status)
      .then((r) => !stale && setItems(r.reports))
      .catch(() => !stale && setError('Не удалось загрузить жалобы'))
    return () => {
      stale = true
    }
  }, [status])

  const act = async (r: AdminReport, fn: () => Promise<unknown>, closeReport = true) => {
    setError('')
    setPendingId(r.id)
    try {
      await fn()
      if (closeReport) {
        await adminApi.resolveReport(r.id)
        setItems((list) => list?.filter((x) => x.id !== r.id) ?? null)
      }
    } catch (err) {
      setError(errorText(err, 'Не получилось'))
    } finally {
      setPendingId(null)
    }
  }

  const deleteMessage = (r: AdminReport) => {
    if (!r.message || !window.confirm('Удалить это сообщение у всех и закрыть жалобу?')) return
    act(r, () => adminApi.deleteMessage(r.message!.id))
  }

  const blockUser = (r: AdminReport) => {
    if (!r.reportedUser || !window.confirm(`Заблокировать ${r.reportedUser.username} на всём сайте и закрыть жалобу?`)) return
    act(r, () => adminApi.block(r.reportedUser!.id))
  }

  return (
    <>
      <div className="tabs tabs-inline" role="tablist" aria-label="Статус жалоб">
        {(['open', 'resolved'] as const).map((s) => (
          <button key={s} type="button" role="tab" aria-selected={status === s} className={status === s ? 'tab tab-active' : 'tab'} onClick={() => setStatus(s)}>
            {s === 'open' ? 'Новые' : 'Закрытые'}
          </button>
        ))}
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {!items && !error && <p className="muted">Загружаем…</p>}
      {items?.length === 0 && <div className="empty-card">{status === 'open' ? 'Новых жалоб нет' : 'Закрытых жалоб пока нет'}</div>}
      <div className="admin-list">
        {items?.map((r) => {
          const busy = pendingId === r.id
          return (
            <article key={r.id} className="admin-row report-row">
              <div className="admin-row-body">
                <strong>
                  {r.message ? 'Сообщение' : 'Игрок'} {r.reportedUser ? `от ${r.reportedUser.username}` : ''}
                  {r.reportedUser?.blocked && <span className="tag tag-danger">заблокирован</span>}
                </strong>
                {r.message && (
                  <blockquote className="report-quote">{r.message.deleted ? <i>сообщение уже удалено</i> : r.message.body}</blockquote>
                )}
                <div className="small">
                  <span className="muted">Причина:</span> {r.reason}
                </div>
                <div className="muted small">
                  пожаловался {r.reporter.username} · {formatShort(r.createdAt)}
                  {r.message?.isDirect && ' · из личной переписки'}
                </div>
              </div>
              {status === 'open' && (
                <div className="admin-row-actions">
                  {r.message && !r.message.isDirect && (
                    <button className="btn btn-ghost btn-sm" onClick={() => navigate(`/chats/${r.message!.conversationId}`)}>
                      Открыть чат
                    </button>
                  )}
                  {r.message && !r.message.isDirect && !r.message.deleted && (
                    <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => deleteMessage(r)}>
                      Удалить сообщение
                    </button>
                  )}
                  {isAdmin(user?.role) && r.reportedUser && !r.reportedUser.blocked && (
                    <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => blockUser(r)}>
                      Заблокировать
                    </button>
                  )}
                  <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(r, async () => {})}>
                    Закрыть
                  </button>
                </div>
              )}
            </article>
          )
        })}
      </div>
    </>
  )
}
