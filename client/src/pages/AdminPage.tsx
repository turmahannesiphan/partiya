import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { adminApi, ApiError } from '../api'
import type { AdminGame, AdminGroup, AdminUser } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { Avatar } from '../components/Avatar'
import { LevelBadge } from '../components/Level'
import { formatGameDate } from '../lib/format'
import { isAdmin, ROLE_LABEL } from '../lib/roles'
import { LocationsTab } from './admin/LocationsTab'
import { ReportsTab } from './admin/ReportsTab'

type Tab = 'reports' | 'users' | 'games' | 'groups' | 'locations'

const TABS: { id: Tab; label: string; adminOnly?: boolean }[] = [
  { id: 'reports', label: 'Жалобы' },
  { id: 'users', label: 'Пользователи', adminOnly: true },
  { id: 'games', label: 'Игры' },
  { id: 'groups', label: 'Группы' },
  { id: 'locations', label: 'Площадки' },
]

export function AdminPage() {
  const { user } = useAuth()
  const admin = isAdmin(user?.role)
  const tabs = TABS.filter((t) => admin || !t.adminOnly)
  const [tab, setTab] = useState<Tab>(tabs[0].id)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{admin ? 'Администрирование' : 'Модерация'}</h1>
          <p className="muted">
            {admin
              ? 'Жалобы, блокировки, модераторы, игры, группы и площадки'
              : 'Жалобы, игры, группы и площадки. Сообщения можно удалять прямо в чате'}
          </p>
        </div>
      </header>

      <div className="tabs tabs-inline" role="tablist" aria-label="Разделы">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'tab tab-active' : 'tab'}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'users' && admin && <UsersTab myId={user!.id} />}
      {tab === 'games' && <GamesTab />}
      {tab === 'groups' && <GroupsTab />}
      {tab === 'reports' && <ReportsTab />}
      {tab === 'locations' && <LocationsTab />}
    </div>
  )
}

const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback)

function UsersTab({ myId }: { myId: number }) {
  const [q, setQ] = useState('')
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [error, setError] = useState('')
  const [pendingId, setPendingId] = useState<number | null>(null)

  useEffect(() => {
    let stale = false
    const timer = setTimeout(() => {
      adminApi
        .users(q.trim())
        .then((r) => !stale && setUsers(r.users))
        .catch((err) => !stale && setError(errorText(err, 'Не удалось загрузить пользователей')))
    }, q ? 300 : 0)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [q])

  const act = async (u: AdminUser, fn: () => Promise<{ user: AdminUser }>) => {
    setError('')
    setPendingId(u.id)
    try {
      const { user } = await fn()
      setUsers((list) => list?.map((x) => (x.id === user.id ? user : x)) ?? null)
    } catch (err) {
      setError(errorText(err, 'Не получилось'))
    } finally {
      setPendingId(null)
    }
  }

  const block = (u: AdminUser) => {
    if (!window.confirm(`Заблокировать ${u.username}? Его сразу выкинет со всех устройств.`)) return
    act(u, () => adminApi.block(u.id))
  }

  return (
    <>
      <input
        className="input search"
        type="search"
        placeholder="Ник или email"
        aria-label="Поиск пользователей по нику или email"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {error && <div className="form-error" role="alert">{error}</div>}
      {!users && !error && <p className="muted">Загружаем…</p>}
      {users?.length === 0 && <div className="empty-card">Никого не нашли</div>}

      <div className="admin-list">
        {users?.map((u) => {
          const editable = u.id !== myId && u.role !== 'admin'
          const busy = pendingId === u.id
          return (
            <article key={u.id} className={`admin-row ${u.blockedAt ? 'admin-row-blocked' : ''}`}>
              <Avatar name={u.username} size={40} userId={u.id} />
              <div className="admin-row-body">
                <div className="person-name">
                  <strong>{u.username}</strong> <LevelBadge level={u.level.level} />
                  {u.role !== 'user' && <span className="tag">{ROLE_LABEL[u.role]}</span>}
                  {u.blockedAt && <span className="tag tag-danger">заблокирован</span>}
                </div>
                <div className="muted small">{u.email}</div>
              </div>
              {editable && (
                <div className="admin-row-actions">
                  {u.role === 'moderator' ? (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(u, () => adminApi.setRole(u.id, 'user'))}>
                      Снять модератора
                    </button>
                  ) : (
                    <button className="btn btn-ghost btn-sm" disabled={busy || !!u.blockedAt} onClick={() => act(u, () => adminApi.setRole(u.id, 'moderator'))}>
                      Сделать модератором
                    </button>
                  )}
                  {u.blockedAt ? (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(u, () => adminApi.unblock(u.id))}>
                      Разблокировать
                    </button>
                  ) : (
                    <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => block(u)}>
                      Заблокировать
                    </button>
                  )}
                </div>
              )}
            </article>
          )
        })}
      </div>
    </>
  )
}

// Общий список игр или групп с кнопками «Чат» и «Удалить»
function useDeletableList<T extends { id: number }>(load: () => Promise<T[]>, remove: (id: number) => Promise<void>) {
  const [items, setItems] = useState<T[] | null>(null)
  const [error, setError] = useState('')
  const [pendingId, setPendingId] = useState<number | null>(null)

  useEffect(() => {
    let stale = false
    load()
      .then((list) => !stale && setItems(list))
      .catch((err) => !stale && setError(errorText(err, 'Не удалось загрузить')))
    return () => {
      stale = true
    }
    // load и remove — функции уровня модуля, не меняются между рендерами
  }, [])

  const del = async (item: T, question: string) => {
    if (!window.confirm(question)) return
    setError('')
    setPendingId(item.id)
    try {
      await remove(item.id)
      setItems((list) => list?.filter((x) => x.id !== item.id) ?? null)
    } catch (err) {
      setError(errorText(err, 'Не удалось удалить'))
    } finally {
      setPendingId(null)
    }
  }

  return { items, error, pendingId, del }
}

const loadGames = () => adminApi.games().then((r) => r.games)
const loadGroups = () => adminApi.groups().then((r) => r.groups)

function GamesTab() {
  const navigate = useNavigate()
  const { items, error, pendingId, del } = useDeletableList<AdminGame>(loadGames, adminApi.deleteGame)

  return (
    <>
      {error && <div className="form-error" role="alert">{error}</div>}
      {!items && !error && <p className="muted">Загружаем…</p>}
      {items?.length === 0 && <div className="empty-card">Игр пока нет</div>}
      <div className="admin-list">
        {items?.map((g) => (
          <article key={g.id} className="admin-row">
            <div className="admin-row-body">
              <strong>{g.title}</strong>
              <div className="muted small">
                {formatGameDate(g.startsAt)} · {g.city.name} · {g.playersCount}/{g.maxPlayers} · орг. {g.host.username}
              </div>
            </div>
            <div className="admin-row-actions">
              <button className="btn btn-ghost btn-sm" onClick={() => navigate(`/chats/${g.conversationId}`)}>
                Чат
              </button>
              <button
                className="btn btn-danger btn-sm"
                disabled={pendingId === g.id}
                onClick={() => del(g, `Удалить игру «${g.title}» вместе с её чатом? Это нельзя отменить.`)}
              >
                Удалить
              </button>
            </div>
          </article>
        ))}
      </div>
    </>
  )
}

function GroupsTab() {
  const navigate = useNavigate()
  const { items, error, pendingId, del } = useDeletableList<AdminGroup>(loadGroups, adminApi.deleteGroup)

  return (
    <>
      {error && <div className="form-error" role="alert">{error}</div>}
      {!items && !error && <p className="muted">Загружаем…</p>}
      {items?.length === 0 && <div className="empty-card">Групп пока нет</div>}
      <div className="admin-list">
        {items?.map((g) => (
          <article key={g.id} className="admin-row">
            <div className="admin-row-body">
              <strong>{g.name}</strong>
              <div className="muted small">
                {g.city?.name ?? 'без города'} · {g.membersCount} уч. · создатель {g.owner.username}
              </div>
            </div>
            <div className="admin-row-actions">
              <button className="btn btn-ghost btn-sm" onClick={() => navigate(`/chats/${g.conversationId}`)}>
                Чат
              </button>
              <button
                className="btn btn-danger btn-sm"
                disabled={pendingId === g.id}
                onClick={() => del(g, `Удалить группу «${g.name}» вместе с её чатом? Это нельзя отменить.`)}
              >
                Удалить
              </button>
            </div>
          </article>
        ))}
      </div>
    </>
  )
}
