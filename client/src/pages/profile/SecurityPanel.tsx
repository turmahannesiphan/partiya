import { useState, type ChangeEvent, type FormEvent } from 'react'
import { ApiError, authApi } from '../../api'
import { Field } from '../../components/Field'

const EMPTY = { currentPassword: '', password: '', passwordConfirm: '' }

// Смена пароля и выход на чужих устройствах — на случай, если пароль утёк
export function SecurityPanel() {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const set = (key: keyof typeof EMPTY) => (e: ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  const reset = () => {
    setForm(EMPTY)
    setErrors({})
    setError('')
  }

  const fail = (err: unknown, fallback: string) => {
    if (err instanceof ApiError) {
      setErrors(err.fields)
      if (!Object.keys(err.fields).length) setError(err.message)
    } else {
      setError(fallback)
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (form.password !== form.passwordConfirm) {
      setErrors({ passwordConfirm: 'Пароли не совпадают' })
      return
    }
    setBusy(true)
    setErrors({})
    setError('')
    try {
      await authApi.changePassword(form)
      reset()
      setEditing(false)
      setNotice('Пароль изменён. На других устройствах нужно войти заново')
    } catch (err) {
      fail(err, 'Не получилось сменить пароль')
    } finally {
      setBusy(false)
    }
  }

  const logoutOthers = async () => {
    setBusy(true)
    setError('')
    try {
      const { count } = await authApi.logoutOthers()
      setNotice(count ? `Вышли на других устройствах: ${count}` : 'Других входов нет — ты только здесь')
    } catch (err) {
      fail(err, 'Не получилось выйти на других устройствах')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Вход и безопасность</h2>
        {!editing && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              reset()
              setNotice('')
              setEditing(true)
            }}
          >
            Сменить пароль
          </button>
        )}
      </div>

      {editing ? (
        <form className="form" onSubmit={submit} noValidate>
          <Field label="Текущий пароль" error={errors.currentPassword}>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              value={form.currentPassword}
              onChange={set('currentPassword')}
              required
            />
          </Field>
          <Field label="Новый пароль" error={errors.password} hint="Минимум 8 символов, буквы и хотя бы одна цифра">
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={set('password')}
              required
            />
          </Field>
          <Field label="Повтори новый пароль" error={errors.passwordConfirm}>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={form.passwordConfirm}
              onChange={set('passwordConfirm')}
              required
            />
          </Field>
          <div className="panel-actions">
            <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>
              {busy ? 'Сохраняем…' : 'Сменить пароль'}
            </button>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={() => {
                reset()
                setEditing(false)
              }}
            >
              Отмена
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="muted small">
            Вход с чужого телефона или компьютера можно закрыть отсюда. Текущий вход останется.
          </p>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={logoutOthers}>
            Выйти на других устройствах
          </button>
        </>
      )}

      {error && <div className="form-error" role="alert">{error}</div>}
      {notice && !editing && <p className="small" role="status">{notice}</p>}
    </section>
  )
}
