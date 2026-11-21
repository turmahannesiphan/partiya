import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { adminApi, ApiError, gamesApi, metaApi } from '../api'
import type { Game, Location } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { Field } from '../components/Field'
import { Modal } from '../components/Modal'
import { PointPicker, type LatLng } from '../components/PointPicker'
import { ShareButton } from '../components/ShareButton'
import { formatGameDate } from '../lib/format'
import { isStaff } from '../lib/roles'

export function GamesPage() {
  const { user, refresh } = useAuth()
  const navigate = useNavigate()
  const [games, setGames] = useState<Game[] | null>(null)
  // null — модалка закрыта, 'new' — новая игра, иначе редактируем эту
  const [editing, setEditing] = useState<Game | 'new' | null>(null)
  const [error, setError] = useState('')
  // id игры, по которой идёт запрос, — чтобы двойной клик не слал второй
  const [pendingId, setPendingId] = useState<number | null>(null)

  useEffect(() => {
    gamesApi.list().then((r) => setGames(r.games)).catch(() => setError('Не удалось загрузить игры'))
  }, [])

  useEffect(() => {
    if (!games || !location.hash) return
    document.querySelector(location.hash)?.scrollIntoView({ block: 'center' })
  }, [games])

  const staff = isStaff(user?.role)

  const remove = async (g: Game, asHost: boolean) => {
    const question = asHost
      ? `Отменить игру «${g.title}»? Чат игры удалится у всех участников.`
      : `Удалить игру «${g.title}» вместе с её чатом? Это нельзя отменить.`
    if (!window.confirm(question)) return
    setError('')
    setPendingId(g.id)
    try {
      await (asHost ? gamesApi.cancel(g.id) : adminApi.deleteGame(g.id))
      setGames((list) => list?.filter((x) => x.id !== g.id) ?? null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не получилось удалить')
    } finally {
      setPendingId(null)
    }
  }

  const replace = (game: Game) => setGames((list) => list?.map((g) => (g.id === game.id ? game : g)) ?? null)

  const join = async (g: Game) => {
    setError('')
    setPendingId(g.id)
    try {
      const { game } = await gamesApi.join(g.id)
      replace(game)
      refresh()
      navigate(`/chats/${game.conversationId}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не получилось вступить')
    } finally {
      setPendingId(null)
    }
  }

  const leave = async (g: Game) => {
    setError('')
    setPendingId(g.id)
    try {
      replace((await gamesApi.leave(g.id)).game)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не получилось выйти')
    } finally {
      setPendingId(null)
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Игры</h1>
          <p className="muted">Ближайшие встречи{user?.city ? ` в городе ${user.city.name}` : ''}</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing('new')}>
          + Создать игру
        </button>
      </header>

      {error && <div className="form-error" role="alert">{error}</div>}
      {!games && !error && <p className="muted">Загружаем…</p>}
      {games?.length === 0 && (
        <div className="empty-card">
          Пока никто ничего не запланировал. Создай первую игру — её увидят все игроки в городе.
        </div>
      )}

      <div className="cards">
        {games?.map((g) => {
          const full = g.playersCount >= g.maxPlayers
          const isHost = g.host.id === user?.id
          return (
            <article key={g.id} id={`game-${g.id}`} className="card">
              <div className="card-top">
                <span className="tag tag-green">{formatGameDate(g.startsAt)}</span>
                {isHost && <span className="tag">ты организатор</span>}
              </div>
              <h2>
                <Link to={`/games/${g.id}`} className="card-link">{g.title}</Link>
              </h2>
              {g.gameName && <div className="card-sub">🎲 {g.gameName}</div>}
              <div className="card-sub">
                📍 {g.location ? `${g.location.name}, ${g.location.address}` : g.place || 'Место уточняется в чате'}
              </div>
              {g.description && <p className="card-desc">{g.description}</p>}

              <div className="seats" aria-label={`Игроков ${g.playersCount} из ${g.maxPlayers}`}>
                {Array.from({ length: g.maxPlayers }, (_, i) => (
                  <span key={i} className={i < g.playersCount ? 'seat seat-taken' : 'seat'} />
                ))}
                <span className="muted">
                  {g.playersCount}/{g.maxPlayers}
                </span>
              </div>
              {!isHost && <div className="muted card-host">Организатор: {g.host.username}</div>}

              <div className="card-actions">
                {g.joined ? (
                  <>
                    <button className="btn btn-primary" onClick={() => navigate(`/chats/${g.conversationId}`)}>
                      Чат игры
                    </button>
                    {!isHost && (
                      <button className="btn btn-ghost" disabled={pendingId === g.id} onClick={() => leave(g)}>
                        Выйти
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    className="btn btn-primary"
                    disabled={full || pendingId === g.id}
                    aria-label={full ? undefined : `Присоединиться к игре «${g.title}»`}
                    onClick={() => join(g)}
                  >
                    {full ? 'Мест нет' : 'Присоединиться'}
                  </button>
                )}
                <ShareButton path={`/games/${g.id}`} />
                {isHost && (
                  <>
                    <button className="btn btn-ghost" onClick={() => setEditing(g)}>
                      Изменить
                    </button>
                    <button className="btn btn-ghost" disabled={pendingId === g.id} onClick={() => remove(g, true)}>
                      Отменить
                    </button>
                  </>
                )}
                {staff && !g.joined && (
                  <button className="btn btn-ghost" onClick={() => navigate(`/chats/${g.conversationId}`)}>
                    Посмотреть чат
                  </button>
                )}
                {staff && !isHost && (
                  <button className="btn btn-danger" disabled={pendingId === g.id} onClick={() => remove(g, false)}>
                    Удалить
                  </button>
                )}
              </div>
            </article>
          )
        })}
      </div>

      {editing && (
        <GameModal
          game={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(game) => {
            const isNew = editing === 'new'
            setEditing(null)
            setGames((list) =>
              [...(list ?? []).filter((x) => x.id !== game.id), game].sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
            )
            if (isNew) {
              refresh()
              navigate(`/chats/${game.conversationId}`)
            }
          }}
        />
      )}
    </div>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')

// формат для input[type=datetime-local] в локальном времени
function toLocalInput(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function defaultStart() {
  const d = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
  d.setHours(19, 0, 0, 0)
  return toLocalInput(d)
}

function GameModal({ game, onClose, onSaved }: { game: Game | null; onClose: () => void; onSaved: (g: Game) => void }) {
  const [locations, setLocations] = useState<Location[]>([])
  const [form, setForm] = useState({
    title: game?.title ?? '',
    gameName: game?.gameName ?? '',
    description: game?.description ?? '',
    place: game?.place ?? '',
    startsAt: game ? toLocalInput(new Date(game.startsAt)) : defaultStart(),
    maxPlayers: String(game?.maxPlayers ?? 4),
    locationId: game?.location ? String(game.location.id) : '',
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const { user } = useAuth()
  const [center, setCenter] = useState<LatLng>([43.2389, 76.8897])
  // точка своего места; если не поставить, сервер сам поищет адрес при сохранении
  const [point, setPoint] = useState<LatLng | null>(game && !game.location && game.point ? [game.point.lat, game.point.lng] : null)
  const [finding, setFinding] = useState<'idle' | 'busy' | 'none'>('idle')

  useEffect(() => {
    metaApi.locations().then((r) => setLocations(r.locations)).catch(console.error)
    metaApi
      .cities()
      .then((r) => {
        const city = r.cities.find((c) => c.id === user?.city?.id)
        if (city) setCenter([city.lat, city.lng])
      })
      .catch(console.error)
  }, [user?.city?.id])

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [key]: e.target.value }))
    setErrors(({ [key]: _old, ...rest }) => rest)
    // адрес поменялся — старая точка уже не про него
    if (key === 'place') {
      setPoint(null)
      setFinding('idle')
    }
  }

  const findAddress = async () => {
    setFinding('busy')
    try {
      const { point: found } = await gamesApi.geocode(form.place)
      setPoint(found ? [found.lat, found.lng] : null)
      setFinding(found ? 'idle' : 'none')
    } catch (err) {
      setErrors((e) => ({ ...e, place: err instanceof ApiError ? err.message : 'Не удалось найти адрес' }))
      setFinding('idle')
    }
  }

  const validate = () => {
    const found: Record<string, string> = {}
    if (form.title.trim().length < 3) found.title = 'Минимум 3 символа'
    const seats = Number(form.maxPlayers)
    if (!Number.isInteger(seats) || seats < 2) found.maxPlayers = 'Хотя бы 2 игрока'
    else if (seats > 30) found.maxPlayers = 'Не больше 30'
    if (!form.startsAt) found.startsAt = 'Укажи дату и время'
    return found
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const found = validate()
    setErrors(found)
    if (Object.keys(found).length) return

    setBusy(true)
    const data = {
      title: form.title,
      gameName: form.gameName,
      description: form.description,
      place: form.locationId ? '' : form.place,
      startsAt: new Date(form.startsAt).toISOString(),
      maxPlayers: Number(form.maxPlayers),
      locationId: form.locationId ? Number(form.locationId) : null,
      placeLat: !form.locationId && point ? point[0] : null,
      placeLng: !form.locationId && point ? point[1] : null,
    }
    try {
      const res = game ? await gamesApi.update(game.id, data) : await gamesApi.create(data)
      onSaved(res.game)
    } catch (err) {
      if (err instanceof ApiError) setErrors(Object.keys(err.fields).length ? err.fields : { _: err.message })
      else setErrors({ _: 'Нет связи с сервером, попробуй ещё раз' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={game ? 'Изменить игру' : 'Новая игра'} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Название встречи" error={errors.title}>
          <input className="input" value={form.title} onChange={set('title')} placeholder="Вечер евроигр" maxLength={80} />
        </Field>
        <Field label="Во что играем" error={errors.gameName}>
          <input className="input" value={form.gameName} onChange={set('gameName')} placeholder="Каркассон, Колонизаторы…" maxLength={80} />
        </Field>
        <div className="form-row">
          <Field label="Когда" error={errors.startsAt}>
            <input className="input" type="datetime-local" value={form.startsAt} onChange={set('startsAt')} />
          </Field>
          <Field label="Мест" error={errors.maxPlayers}>
            <input className="input" type="number" inputMode="numeric" min={2} max={30} value={form.maxPlayers} onChange={set('maxPlayers')} />
          </Field>
        </div>
        {locations.length > 0 && (
          <Field label="Площадка" error={errors.locationId}>
            <select className="input" value={form.locationId} onChange={set('locationId')}>
              <option value="">Своё место</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.recommended ? '★ ' : ''}
                  {l.name} — {l.address}
                </option>
              ))}
            </select>
          </Field>
        )}
        {!form.locationId && (
          <Field label="Где" error={errors.place} hint="Адрес или ориентир. Можно оставить пустым и договориться в чате">
            <input className="input" value={form.place} onChange={set('place')} placeholder="Антикафе на Абая 52" maxLength={120} />
          </Field>
        )}
        {!form.locationId && form.place.trim().length >= 3 && (
          <Field
            label="Точка на карте"
            hint={
              finding === 'none'
                ? 'По адресу не нашлось — нажми на карту, где вы играете'
                : point
                  ? 'Нажми в другое место, чтобы поправить'
                  : 'Найди по адресу или нажми на карту. Можно пропустить — поищем сами при сохранении'
            }
          >
            <button type="button" className="btn btn-ghost btn-sm find-btn" disabled={finding === 'busy'} onClick={findAddress}>
              {finding === 'busy' ? 'Ищем…' : 'Найти по адресу'}
            </button>
            <PointPicker
              center={center}
              point={point}
              onPick={(p) => {
                setPoint(p)
                setFinding('idle')
              }}
            />
          </Field>
        )}
        <Field label="Описание" error={errors.description}>
          <textarea className="input" rows={3} value={form.description} onChange={set('description')} maxLength={1000} placeholder="Уровень игроков, что взять с собой…" />
        </Field>
        {errors._ && <div className="form-error" role="alert">{errors._}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Сохраняем…' : game ? 'Сохранить' : 'Создать игру'}
        </button>
      </form>
    </Modal>
  )
}
