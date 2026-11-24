import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { adminApi, ApiError, groupsApi } from '../api'
import type { Group } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { ActionMenu, MenuItem, MenuItemDanger, MenuLink } from '../components/ActionMenu'
import { Field } from '../components/Field'
import { Modal } from '../components/Modal'
import { ShareButton } from '../components/ShareButton'
import { plural } from '../lib/format'
import { isStaff } from '../lib/roles'

export function GroupsPage() {
  const { user, refresh } = useAuth()
  const navigate = useNavigate()
  const [groups, setGroups] = useState<Group[] | null>(null)
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const [pendingId, setPendingId] = useState<number | null>(null)

  useEffect(() => {
    // stale: ответ на старый запрос может прийти позже нового и затереть его
    let stale = false
    const timer = setTimeout(() => {
      groupsApi
        .list(q.trim())
        .then((r) => {
          if (stale) return
          setGroups(r.groups)
          setError('')
        })
        .catch(() => !stale && setError('Не удалось загрузить группы'))
    }, q ? 300 : 0)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [q])

  const staff = isStaff(user?.role)

  const remove = async (g: Group, asOwner: boolean) => {
    if (!window.confirm(`Удалить группу «${g.name}» вместе с её чатом? Это нельзя отменить.`)) return
    setError('')
    setPendingId(g.id)
    try {
      await (asOwner ? groupsApi.remove(g.id) : adminApi.deleteGroup(g.id))
      setGroups((list) => list?.filter((x) => x.id !== g.id) ?? null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не получилось удалить')
    } finally {
      setPendingId(null)
    }
  }

  const replace = (group: Group) => setGroups((list) => list?.map((g) => (g.id === group.id ? group : g)) ?? null)

  const join = async (g: Group) => {
    setError('')
    setPendingId(g.id)
    try {
      const { group } = await groupsApi.join(g.id)
      replace(group)
      refresh()
      navigate(`/chats/${group.conversationId}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не получилось вступить')
    } finally {
      setPendingId(null)
    }
  }

  const leave = async (g: Group) => {
    setError('')
    setPendingId(g.id)
    try {
      replace((await groupsApi.leave(g.id)).group)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не получилось выйти')
    } finally {
      setPendingId(null)
    }
  }

  // свой город — наверх
  const sorted = groups && [...groups].sort((a, b) => Number(b.city?.id === user?.city?.id) - Number(a.city?.id === user?.city?.id))

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Группы</h1>
          <p className="muted">Сообщества по интересам с общим чатом</p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          + Создать группу
        </button>
      </header>

      <input className="input search" type="search" placeholder="Найти группу" aria-label="Поиск групп" value={q} onChange={(e) => setQ(e.target.value)} />
      {error && <div className="form-error" role="alert">{error}</div>}
      {!groups && !error && <p className="muted">Загружаем…</p>}
      {sorted?.length === 0 && (
        <div className="empty-card">{q.trim() ? 'Ничего не нашли — можно создать такую группу.' : 'Групп пока нет — создай первую.'}</div>
      )}

      <div className="cards">
        {sorted?.map((g) => {
          const mine = g.owner.id === user?.id
          return (
            <article key={g.id} className="card">
              <div className="card-top">
                {g.city && <span className="tag">{g.city.name}</span>}
                {mine && <span className="tag">твоя группа</span>}
                {((g.joined && !mine) || (staff && !g.joined) || mine || staff) && (
                  <ActionMenu label={`Ещё действия с группой «${g.name}»`}>
                    {staff && !g.joined && <MenuLink to={`/chats/${g.conversationId}`}>Посмотреть чат</MenuLink>}
                    {g.joined && !mine && (
                      <MenuItem onSelect={() => leave(g)} disabled={pendingId === g.id}>
                        Выйти из группы
                      </MenuItem>
                    )}
                    {(mine || staff) && (
                      <MenuItemDanger onSelect={() => remove(g, mine)} disabled={pendingId === g.id}>
                        {mine ? 'Удалить группу' : 'Удалить (модерация)'}
                      </MenuItemDanger>
                    )}
                  </ActionMenu>
                )}
              </div>
              <h2>
                <Link to={`/groups/${g.id}`} className="card-link">{g.name}</Link>
              </h2>
              {g.description && <p className="card-desc">{g.description}</p>}
              <div className="muted">
                {g.membersCount} {plural(g.membersCount, 'участник', 'участника', 'участников')}
              </div>
              <div className="card-actions">
                {g.joined ? (
                  <Link className="btn btn-primary" to={`/chats/${g.conversationId}`}>
                    Открыть чат
                  </Link>
                ) : (
                  <button className="btn btn-primary" disabled={pendingId === g.id} aria-label={`Вступить в группу «${g.name}»`} onClick={() => join(g)}>
                    Вступить
                  </button>
                )}
                <ShareButton path={`/groups/${g.id}`} className="btn btn-ghost btn-sm" />
              </div>
            </article>
          )
        })}
      </div>

      {creating && (
        <CreateGroupModal
          onClose={() => setCreating(false)}
          onCreated={(group) => {
            refresh()
            navigate(`/chats/${group.conversationId}`)
          }}
        />
      )}
    </div>
  )
}

function CreateGroupModal({ onClose, onCreated }: { onClose: () => void; onCreated: (g: Group) => void }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (name.trim().length < 3) {
      setErrors({ name: 'Минимум 3 символа' })
      return
    }
    setBusy(true)
    try {
      const { group } = await groupsApi.create({ name, description })
      onCreated(group)
    } catch (err) {
      if (err instanceof ApiError) setErrors(Object.keys(err.fields).length ? err.fields : { _: err.message })
      else setErrors({ _: 'Нет связи с сервером, попробуй ещё раз' })
      setBusy(false)
    }
  }

  return (
    <Modal title="Новая группа" onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Название" error={errors.name}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, «Кооперативы на Сайране»" maxLength={60} />
        </Field>
        <Field label="О чём группа" error={errors.description}>
          <textarea className="input" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} placeholder="Во что играете, как часто собираетесь, ждёте ли новичков" />
        </Field>
        {errors._ && <div className="form-error" role="alert">{errors._}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Создаём…' : 'Создать группу'}
        </button>
      </form>
    </Modal>
  )
}
