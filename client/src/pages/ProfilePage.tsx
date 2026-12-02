import { useRef, useState } from 'react'
import { ApiError, meApi } from '../api'
import { useAuth } from '../auth/AuthContext'
import { Avatar } from '../components/Avatar'
import { LevelProgress } from '../components/Level'
import { CityPicker, InterestPicker } from '../components/Pickers'
import { toSquareJpeg } from '../lib/image'
import { SecurityPanel } from './profile/SecurityPanel'

type Editing = null | 'city' | 'interests' | 'bio'

export function ProfilePage() {
  const { user, setUser, logout } = useAuth()
  const [editing, setEditing] = useState<Editing>(null)
  const [cityId, setCityId] = useState<number | null>(user!.city?.id ?? null)
  const [interestIds, setInterestIds] = useState(user!.interests.map((i) => i.id))
  const [bio, setBio] = useState(user!.bio)
  const [error, setError] = useState('')
  const [photoBusy, setPhotoBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  if (!user) return null

  // черновик каждый раз берём из актуального профиля, «Отмена» его просто выбрасывает
  const startEdit = (what: Exclude<Editing, null>) => {
    setError('')
    setCityId(user.city?.id ?? null)
    setInterestIds(user.interests.map((i) => i.id))
    setBio(user.bio)
    setEditing(what)
  }
  const cancel = () => {
    setError('')
    setEditing(null)
  }

  const save = async (fn: () => Promise<{ user: typeof user }>) => {
    setError('')
    try {
      const res = await fn()
      setUser(res.user)
      setEditing(null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось сохранить')
    }
  }

  const uploadPhoto = async (file: File | undefined) => {
    if (!file) return
    setError('')
    setPhotoBusy(true)
    try {
      setUser((await meApi.setAvatar(await toSquareJpeg(file))).user)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не получилось загрузить фото — попробуй другой файл')
    } finally {
      setPhotoBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const removePhoto = () => save(() => meApi.removeAvatar())

  return (
    <div className="page page-narrow">
      <section className="profile-head">
        <Avatar name={user.username} size={84} userId={user.id} version={user.avatarVersion} />
        <div>
          <h1>{user.username}</h1>
          <div className="muted">{user.email} · почту видишь только ты</div>
          <div className="panel-actions">
            <button className="btn btn-ghost btn-sm" disabled={photoBusy} onClick={() => fileRef.current?.click()}>
              {photoBusy ? 'Загружаем…' : user.hasAvatar ? 'Сменить фото' : 'Добавить фото'}
            </button>
            {user.hasAvatar && (
              <button className="btn btn-ghost btn-sm" disabled={photoBusy} onClick={removePhoto}>
                Убрать фото
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => uploadPhoto(e.target.files?.[0])} />
        </div>
      </section>

      <section className="panel">
        <h2>Уровень</h2>
        <LevelProgress level={user.level} />
        <p className="muted small">Опыт дают за создание игр и групп и за вступление в них.</p>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>О себе</h2>
          {editing !== 'bio' && <button className="btn btn-ghost btn-sm" onClick={() => startEdit('bio')}>Изменить</button>}
        </div>
        {editing === 'bio' ? (
          <>
            <textarea className="input" rows={3} maxLength={300} value={bio} onChange={(e) => setBio(e.target.value)} />
            <div className="panel-actions">
              <button className="btn btn-primary btn-sm" onClick={() => save(() => meApi.update({ bio }))}>Сохранить</button>
              <button className="btn btn-ghost btn-sm" onClick={cancel}>Отмена</button>
            </div>
          </>
        ) : (
          <p>{user.bio || <span className="muted">Расскажи, во что любишь играть и как часто</span>}</p>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Город</h2>
          {editing !== 'city' && <button className="btn btn-ghost btn-sm" onClick={() => startEdit('city')}>Изменить</button>}
        </div>
        {editing === 'city' ? (
          <>
            <CityPicker value={cityId} onChange={setCityId} />
            <div className="panel-actions">
              <button className="btn btn-primary btn-sm" disabled={!cityId} onClick={() => save(() => meApi.setCity(cityId!))}>
                Сохранить
              </button>
              <button className="btn btn-ghost btn-sm" onClick={cancel}>Отмена</button>
            </div>
          </>
        ) : (
          <p>{user.city?.name ?? '—'}</p>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Интересы</h2>
          {editing !== 'interests' && <button className="btn btn-ghost btn-sm" onClick={() => startEdit('interests')}>Изменить</button>}
        </div>
        {editing === 'interests' ? (
          <>
            <InterestPicker value={interestIds} onChange={setInterestIds} />
            <div className="panel-actions">
              <button className="btn btn-primary btn-sm" disabled={!interestIds.length} onClick={() => save(() => meApi.setInterests(interestIds))}>
                Сохранить
              </button>
              <button className="btn btn-ghost btn-sm" onClick={cancel}>Отмена</button>
            </div>
          </>
        ) : (
          <div className="chips">
            {user.interests.map((i) => (
              <span key={i.id} className="chip">{i.name}</span>
            ))}
          </div>
        )}
      </section>

      {error && <div className="form-error" role="alert">{error}</div>}

      <SecurityPanel />

      <button className="btn btn-danger" onClick={logout}>
        Выйти из аккаунта
      </button>
    </div>
  )
}
