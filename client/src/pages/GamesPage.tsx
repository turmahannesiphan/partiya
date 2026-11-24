import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { adminApi, ApiError, gamesApi, metaApi } from '../api'
import type { Game, Location } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { ActionMenu, MenuItem, MenuItemDanger, MenuLink } from '../components/ActionMenu'
import { Avatar } from '../components/Avatar'
import { Field } from '../components/Field'
import { Icon } from '../components/Icon'
import { Modal } from '../components/Modal'
import { PointPicker, type LatLng } from '../components/PointPicker'
import { ShareButton } from '../components/ShareButton'
import { gameDateParts, plural } from '../lib/format'
import { isStaff } from '../lib/roles'

type When = 'all' | 'today' | 'weekend' | 'week'

const WHEN: { id: When; label: string }[] = [
  { id: 'all', label: 'Все даты' },
  { id: 'today', label: 'Сегодня' },
  { id: 'weekend', label: 'Выходные' },
  { id: 'week', label: '7 дней' },
]

const DAY = 86_400_000

function matchesWhen(iso: string, when: When) {
  if (when === 'all') return true
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const t = new Date(iso).getTime()
  if (when === 'today') return t < today + DAY
  if (when === 'week') return t < today + 7 * DAY
  // ближайшие суббота и воскресенье; в воскресенье — только оно
  const dow = now.getDay()
  const saturday = dow === 0 ? today - DAY : today + (6 - dow) * DAY
  return t >= saturday && t < saturday + 2 * DAY
}

function searchText(g: Game) {
  return [g.title, g.gameName, g.place, g.location?.name, g.location?.address, g.host.username].join(' ').toLowerCase()
}

export function GamesPage() {
  const { user, refresh } = useAuth()
  const navigate = useNavigate()
  const [games, setGames] = useState<Game[] | null>(null)
  // null — модалка закрыта, 'new' — новая игра, иначе редактируем эту
  const [editing, setEditing] = useState<Game | 'new' | null>(null)
  const [error, setError] = useState('')
  // id игры, по которой идёт запрос, — чтобы двойной клик не слал второй
  const [pendingId, setPendingId] = useState<number | null>(null)

  // фильтры живут в адресе — ссылкой можно поделиться, «назад» их не теряет
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const when = (WHEN.find((w) => w.id === params.get('when'))?.id ?? 'all') as When
  const onlyFree = params.get('free') === '1'
  const onlyMine = params.get('mine') === '1'
  const filtered = q || when !== 'all' || onlyFree || onlyMine

  const setParam = (key: string, value: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )

  useEffect(() => {
    gamesApi.list().then((r) => setGames(r.games)).catch(() => setError('Не удалось загрузить игры. Обновите страницу'))
  }, [])

  useEffect(() => {
    if (!games || !location.hash) return
    document.querySelector(location.hash)?.scrollIntoView({ block: 'center' })
  }, [games])

  const visible = useMemo(() => {
    if (!games) return null
    const needle = q.trim().toLowerCase()
    return games.filter(
      (g) =>
        (!needle || searchText(g).includes(needle)) &&
        matchesWhen(g.startsAt, when) &&
        (!onlyFree || g.playersCount < g.maxPlayers) &&
        (!onlyMine || g.joined),
    )
  }, [games, q, when, onlyFree, onlyMine])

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
    <div className="page games-page">
      <header className="page-head">
        <div>
          <h1>Игры</h1>
          <p className="muted">Ближайшие встречи{user?.city ? ` в городе ${user.city.name}` : ''}</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing('new')}>
          + Создать игру
        </button>
      </header>

      <section className="game-filters" aria-label="Фильтры игр">
        <label className="game-search">
          <Icon name="search" size={18} />
          <input
            className="input"
            type="search"
            name="q"
            autoComplete="off"
            placeholder="Игра, место или организатор…"
            aria-label="Поиск игр"
            value={q}
            onChange={(e) => setParam('q', e.target.value || null)}
          />
        </label>
        <div className="filter-row">
          <div className="segmented" role="group" aria-label="Когда">
            {WHEN.map((w) => (
              <button
                key={w.id}
                type="button"
                className="segment"
                aria-pressed={when === w.id}
                onClick={() => setParam('when', w.id === 'all' ? null : w.id)}
              >
                {w.label}
              </button>
            ))}
          </div>
          <div className="filter-toggles">
            <button type="button" className="toggle-chip" aria-pressed={onlyFree} onClick={() => setParam('free', onlyFree ? null : '1')}>
              Есть места
            </button>
            <button type="button" className="toggle-chip" aria-pressed={onlyMine} onClick={() => setParam('mine', onlyMine ? null : '1')}>
              Я иду
            </button>
          </div>
        </div>
      </section>

      {error && <div className="form-error" role="alert">{error}</div>}

      {visible && (
        <p className="games-count muted" aria-live="polite">
          {visible.length
            ? `${visible.length} ${plural(visible.length, 'игра', 'игры', 'игр')}${filtered ? ' по фильтрам' : ''}`
            : ''}
        </p>
      )}

      {!games && !error && (
        <div className="game-grid" aria-busy="true" aria-label="Загружаем игры…">
          {[0, 1, 2].map((i) => (
            <div key={i} className="game-card game-card-skeleton" />
          ))}
        </div>
      )}

      {games?.length === 0 && (
        <div className="empty-card games-empty">
          <p>Пока никто ничего не запланировал. Создайте первую игру — её увидят все игроки в городе.</p>
          <button className="btn btn-primary" onClick={() => setEditing('new')}>
            Создать игру
          </button>
        </div>
      )}
      {games && games.length > 0 && visible?.length === 0 && (
        <div className="empty-card games-empty">
          <p>По этим фильтрам игр нет. Попробуйте другие даты или создайте свою.</p>
          <button type="button" className="btn-text" onClick={() => setParams({}, { replace: true })}>
            Сбросить фильтры
          </button>
        </div>
      )}

      <div className="game-grid">
        {visible?.map((g) => (
          <GameCard
            key={g.id}
            game={g}
            isHost={g.host.id === user?.id}
            busy={pendingId === g.id}
            onJoin={() => join(g)}
            menu={
              <GameMenu
                game={g}
                isHost={g.host.id === user?.id}
                staff={staff}
                busy={pendingId === g.id}
                onEdit={() => setEditing(g)}
                onLeave={() => leave(g)}
                onCancel={() => remove(g, true)}
                onDelete={() => remove(g, false)}
              />
            }
          />
        ))}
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

type CardProps = { game: Game; isHost: boolean; busy: boolean; onJoin: () => void; menu: ReactNode }

function GameCard({ game: g, isHost, busy, onJoin, menu }: CardProps) {
  const date = gameDateParts(g.startsAt)
  const full = g.playersCount >= g.maxPlayers
  const place = g.location ? `${g.location.name}, ${g.location.address}` : g.place

  return (
    <article id={`game-${g.id}`} className="game-card">
      <header className="game-when">
        <div className={date.soon ? 'date-stub date-stub-soon' : 'date-stub'} aria-hidden>
          <span className="date-stub-day">{date.day}</span>
          <span className="date-stub-month">{date.month}</span>
        </div>
        <div className="game-when-text">
          <span className="game-weekday">{date.weekday}</span>
          <span className="game-time">
            <Icon name="clock" size={16} /> {date.time}
          </span>
        </div>
        {menu}
      </header>

      <div className="game-body">
        <h2 className="game-title">
          <Link to={`/games/${g.id}`} className="card-link">
            {g.title}
          </Link>
        </h2>
        {g.gameName && (
          <p className="game-name">
            <Icon name="dice" size={16} /> {g.gameName}
          </p>
        )}
        <p className={place ? 'game-place' : 'game-place game-place-tbd'}>
          <Icon name="pin" size={16} />
          <span>{place || 'Место обсудим в чате'}</span>
        </p>
        {g.description && <p className="game-desc">{g.description}</p>}
      </div>

      <SeatTrack taken={g.playersCount} total={g.maxPlayers} />

      <div className="game-host">
        <Avatar name={g.host.username} size={24} userId={g.host.id} />
        <span>{isHost ? 'Вы организатор' : <>Ведёт <strong>{g.host.username}</strong></>}</span>
        {g.joined && !isHost && <span className="tag tag-green">Вы идёте</span>}
      </div>

      <footer className="game-actions">
        {g.joined ? (
          <Link className="btn btn-primary" to={`/chats/${g.conversationId}`}>
            Чат игры
          </Link>
        ) : (
          <button
            className="btn btn-primary"
            disabled={full || busy}
            aria-label={full ? undefined : `Присоединиться к игре «${g.title}»`}
            onClick={onJoin}
          >
            {full ? 'Мест нет' : busy ? 'Записываем…' : 'Присоединиться'}
          </button>
        )}
        <ShareButton path={`/games/${g.id}`} className="btn btn-ghost btn-sm" />
      </footer>
    </article>
  )
}

// больше 10 фишек в карточку не влезает — остаток показываем числом
const MAX_SEATS_SHOWN = 10

function SeatTrack({ taken, total }: { taken: number; total: number }) {
  const free = Math.max(total - taken, 0)
  const shown = Math.min(total, MAX_SEATS_SHOWN)
  const caption =
    free === 0 ? 'Мест нет' : free === 1 ? 'Последнее место' : `Свободно ${free} ${plural(free, 'место', 'места', 'мест')}`

  return (
    <div className="seat-track">
      <div className="seat-row" role="img" aria-label={`Игроков ${taken} из ${total}`}>
        {Array.from({ length: shown }, (_, i) => (
          <span key={i} className={i < taken ? 'slot slot-taken' : 'slot'} />
        ))}
        {total > shown && <span className="slot-more">+{total - shown}</span>}
      </div>
      <span className={free === 1 ? 'seat-caption seat-caption-hot' : 'seat-caption'}>
        {caption} <span className="seat-count">· {taken}/{total}</span>
      </span>
    </div>
  )
}

type MenuProps = {
  game: Game
  isHost: boolean
  staff: boolean
  busy: boolean
  onEdit: () => void
  onLeave: () => void
  onCancel: () => void
  onDelete: () => void
}

// второстепенные действия; если показать нечего — меню не рисуем
function GameMenu({ game: g, isHost, staff, busy, onEdit, onLeave, onCancel, onDelete }: MenuProps) {
  const canLeave = g.joined && !isHost
  const canPeek = staff && !g.joined
  const canDelete = staff && !isHost
  if (!isHost && !canLeave && !canPeek && !canDelete) return null

  return (
    <ActionMenu label={`Ещё действия с игрой «${g.title}»`}>
      {isHost && <MenuItem onSelect={onEdit}>Изменить</MenuItem>}
      {canPeek && <MenuLink to={`/chats/${g.conversationId}`}>Посмотреть чат</MenuLink>}
      {canLeave && (
        <MenuItem onSelect={onLeave} disabled={busy}>
          Выйти из игры
        </MenuItem>
      )}
      {isHost && (
        <MenuItemDanger onSelect={onCancel} disabled={busy}>
          Отменить игру
        </MenuItemDanger>
      )}
      {canDelete && (
        <MenuItemDanger onSelect={onDelete} disabled={busy}>
          Удалить (модерация)
        </MenuItemDanger>
      )}
    </ActionMenu>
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
