import { useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { ApiError, chatApi, usersApi } from '../api'
import type { User } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { Avatar } from '../components/Avatar'
import { LevelBadge } from '../components/Level'
import { ReportModal } from '../components/ReportModal'

export function UserPage() {
  const { username = '' } = useParams()
  const { user: me } = useAuth()
  const navigate = useNavigate()
  const [user, setUser] = useState<(User & { blockedByMe: boolean }) | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reporting, setReporting] = useState(false)

  useEffect(() => {
    let stale = false
    setUser(null)
    setError('')
    usersApi
      .profile(username)
      .then((r) => !stale && setUser(r.user))
      .catch((err) => !stale && setError(err instanceof ApiError ? err.message : 'Не удалось загрузить профиль'))
    return () => {
      stale = true
    }
  }, [username])

  if (me && username.toLowerCase() === me.username) return <Navigate to="/profile" replace />

  const write = async () => {
    if (!user) return
    setBusy(true)
    try {
      const { conversationId } = await chatApi.openDirect(user.id)
      navigate(`/chats/${conversationId}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не получилось открыть чат')
      setBusy(false)
    }
  }

  const toggleBlock = async () => {
    if (!user) return
    if (!user.blockedByMe && !window.confirm(`Заблокировать ${user.username}? Писать тебе и находить тебя в поиске будет нельзя.`)) return
    setError('')
    try {
      await (user.blockedByMe ? usersApi.unblock(user.id) : usersApi.block(user.id))
      setUser({ ...user, blockedByMe: !user.blockedByMe })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не получилось')
    }
  }

  const myInterests = new Set(me?.interests.map((i) => i.id))

  return (
    <div className="page page-narrow">
      <Link to="/people" className="back-link">← Игроки</Link>
      {error && <div className="form-error" role="alert">{error}</div>}
      {!user && !error && <p className="muted">Загружаем…</p>}
      {user && (
        <>
          <section className="profile-head">
            <Avatar name={user.username} size={84} userId={user.id} version={user.avatarVersion} />
            <div>
              <h1>{user.username}</h1>
              <div className="muted">
                <LevelBadge level={user.level.level} /> {user.level.title}
                {user.city && ` · ${user.city.name}`}
              </div>
            </div>
          </section>

          <section className="panel">
            <h2>О себе</h2>
            <p className="profile-bio">{user.bio || <span className="muted">О себе пока ничего нет</span>}</p>
          </section>

          <section className="panel">
            <h2>Любит играть</h2>
            {user.interests.length ? (
              <div className="chips">
                {user.interests.map((i) => (
                  <span key={i.id} className={`chip chip-sm ${myInterests.has(i.id) ? 'chip-match' : ''}`}>
                    {i.name}
                  </span>
                ))}
              </div>
            ) : (
              <p className="muted">Интересы не указаны</p>
            )}
          </section>

          <div className="card-actions">
            {!user.blockedByMe && (
              <button className="btn btn-primary" disabled={busy} onClick={write}>
                Написать
              </button>
            )}
            <button className="btn btn-ghost" onClick={toggleBlock}>
              {user.blockedByMe ? 'Разблокировать' : 'Заблокировать'}
            </button>
            <button className="btn btn-ghost" onClick={() => setReporting(true)}>
              Пожаловаться
            </button>
          </div>
          {reporting && <ReportModal target={{ userId: user.id }} subject={`игрока ${user.username}`} onClose={() => setReporting(false)} />}
        </>
      )}
    </div>
  )
}
