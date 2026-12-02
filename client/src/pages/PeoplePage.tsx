import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { chatApi, usersApi } from '../api'
import type { SuggestedUser, User } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { Avatar } from '../components/Avatar'
import { LevelBadge } from '../components/Level'
import { errorText } from '../lib/errors'

export function PeoplePage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [suggested, setSuggested] = useState<SuggestedUser[] | null>(null)
  const [q, setQ] = useState('')
  // null — поиск ещё идёт
  const [found, setFound] = useState<User[] | null>([])
  const [error, setError] = useState('')
  const [pendingId, setPendingId] = useState<number | null>(null)

  useEffect(() => {
    usersApi.suggested().then((r) => setSuggested(r.users)).catch(() => setError('Не удалось загрузить игроков'))
  }, [])

  useEffect(() => {
    if (q.trim().length < 2) {
      setFound([])
      return
    }
    let stale = false
    setFound(null)
    const timer = setTimeout(() => {
      usersApi
        .search(q.trim())
        .then((r) => !stale && setFound(r.users))
        .catch(() => {
          if (stale) return
          setFound([])
          setError('Поиск не сработал, попробуй ещё раз')
        })
    }, 300)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [q])

  const write = async (u: User) => {
    if (pendingId) return
    setPendingId(u.id)
    try {
      const { conversationId } = await chatApi.openDirect(u.id)
      navigate(`/chats/${conversationId}`)
    } catch (err) {
      setError(errorText(err, 'Не получилось открыть чат'))
      setPendingId(null)
    }
  }

  const myInterests = new Set(user?.interests.map((i) => i.id))
  const searching = q.trim().length >= 2
  const list: User[] = (searching ? found : suggested) ?? []

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Игроки</h1>
          <p className="muted">
            {searching ? 'Результаты поиска' : `Настольщики${user?.city ? ` в городе ${user.city.name}` : ''} — сначала с похожими интересами`}
          </p>
        </div>
      </header>

      <input className="input search" type="search" placeholder="Поиск по нику" aria-label="Поиск игроков по нику" value={q} onChange={(e) => setQ(e.target.value)} />
      {error && <div className="form-error" role="alert">{error}</div>}
      {(searching ? !found : !suggested) && !error && <p className="muted">Ищем…</p>}
      {searching && found?.length === 0 && <div className="empty-card">Никого с таким ником не нашли</div>}
      {!searching && suggested?.length === 0 && (
        <div className="empty-card">В твоём городе пока мало игроков. Создай игру или группу — так тебя найдут быстрее.</div>
      )}

      <div className="people">
        {list.map((u) => (
          <article key={u.id} className="person">
            <Avatar name={u.username} size={52} userId={u.id} version={u.avatarVersion} />
            <div className="person-body">
              <div className="person-name">
                <Link to={`/people/${u.username}`} className="person-link"><strong>{u.username}</strong></Link> <LevelBadge level={u.level.level} />
                <span className="muted"> · {u.level.title}</span>
              </div>
              {u.city && u.city.id !== user?.city?.id && <div className="muted">{u.city.name}</div>}
              {u.bio && <p>{u.bio}</p>}
              <div className="chips">
                {u.interests.map((i) => (
                  <span key={i.id} className={`chip chip-sm ${myInterests.has(i.id) ? 'chip-match' : ''}`}>
                    {i.name}
                  </span>
                ))}
              </div>
            </div>
            <button className="btn btn-ghost person-write" disabled={pendingId === u.id} aria-label={`Написать ${u.username}`} onClick={() => write(u)}>
              Написать
            </button>
          </article>
        ))}
      </div>
    </div>
  )
}
