import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, gamesApi, groupsApi } from '../api'
import type { Game, Group } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { formatGameDate, plural } from '../lib/format'
import { clearReturn } from '../lib/returnTo'
import { ShareButton } from '../components/ShareButton'

// Страница по ссылке-приглашению: показываем игру или группу и даём вступить в один клик
export function InvitePage({ kind }: { kind: 'game' | 'group' }) {
  const id = Number(useParams().id)
  const { refresh } = useAuth()
  const navigate = useNavigate()
  const [item, setItem] = useState<Game | Group | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    clearReturn()
    let stale = false
    setItem(null)
    setError('')
    const load = kind === 'game' ? gamesApi.get(id).then((r) => r.game) : groupsApi.get(id).then((r) => r.group)
    load
      .then((x) => !stale && setItem(x))
      .catch((err) => !stale && setError(err instanceof ApiError && err.status === 404 ? 'Ссылка устарела — такой больше нет' : 'Не удалось загрузить'))
    return () => {
      stale = true
    }
  }, [kind, id])

  const join = async () => {
    if (!item) return
    setBusy(true)
    setError('')
    try {
      const joined = kind === 'game' ? (await gamesApi.join(item.id)).game : (await groupsApi.join(item.id)).group
      refresh()
      navigate(`/chats/${joined.conversationId}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не получилось вступить')
      setBusy(false)
    }
  }

  const back = kind === 'game' ? { to: '/games', label: '← Все игры' } : { to: '/groups', label: '← Все группы' }

  return (
    <div className="page page-narrow">
      <Link to={back.to} className="back-link">{back.label}</Link>
      {error && <div className="form-error" role="alert">{error}</div>}
      {!item && !error && <p className="muted">Загружаем…</p>}
      {item && (
        <article className="card invite-card">
          {'startsAt' in item ? <GameInfo game={item} /> : <GroupInfo group={item} />}
          <div className="card-actions">
            {item.joined ? (
              <button className="btn btn-primary" onClick={() => navigate(`/chats/${item.conversationId}`)}>
                Открыть чат
              </button>
            ) : (
              <button
                className="btn btn-primary"
                disabled={busy || ('startsAt' in item && item.playersCount >= item.maxPlayers)}
                onClick={join}
              >
                {'startsAt' in item ? (item.playersCount >= item.maxPlayers ? 'Мест нет' : 'Присоединиться') : 'Вступить'}
              </button>
            )}
            <ShareButton path={`/${kind === 'game' ? 'games' : 'groups'}/${item.id}`} />
          </div>
        </article>
      )}
    </div>
  )
}

function GameInfo({ game }: { game: Game }) {
  return (
    <>
      <div className="card-top">
        <span className="tag tag-green">{formatGameDate(game.startsAt)}</span>
      </div>
      <h1 className="invite-title">{game.title}</h1>
      {game.gameName && <div className="card-sub">🎲 {game.gameName}</div>}
      <div className="card-sub">📍 {game.location ? `${game.location.name}, ${game.location.address}` : game.place || 'Место уточняется в чате'}</div>
      {game.description && <p className="card-desc">{game.description}</p>}
      <div className="muted">
        Игроков {game.playersCount} из {game.maxPlayers} · организатор <Link to={`/people/${game.host.username}`}>{game.host.username}</Link>
      </div>
    </>
  )
}

function GroupInfo({ group }: { group: Group }) {
  return (
    <>
      {group.city && (
        <div className="card-top">
          <span className="tag">{group.city.name}</span>
        </div>
      )}
      <h1 className="invite-title">{group.name}</h1>
      {group.description && <p className="card-desc">{group.description}</p>}
      <div className="muted">
        {group.membersCount} {plural(group.membersCount, 'участник', 'участника', 'участников')} · создатель{' '}
        <Link to={`/people/${group.owner.username}`}>{group.owner.username}</Link>
      </div>
    </>
  )
}
