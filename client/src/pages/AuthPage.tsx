import { type FormEvent,useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { ApiError, authApi } from '../api'
import { afterLoginPath, useAuth } from '../auth/AuthContext'
import { Field } from '../components/Field'
import { TableScene } from '../components/TableScene'
import { errorText } from '../lib/errors'

type Mode = 'login' | 'register'

export function AuthPage() {
  const [mode, setMode] = useState<Mode>('login')

  return (
    <div className="auth">
      <div className="auth-hero">
        <div className="brand brand-lg">
          <img src="/favicon.svg" alt="" width={48} height={48} />
          <span>Партия</span>
        </div>
        <TableScene />
        <h1>Найди, с кем сыграть</h1>
        <p>Чаты для настольщиков, игры рядом с домом, группы по интересам и клубы на карте.</p>
        <ul className="auth-points">
          <li>Собирай партию за вечер в Алматы</li>
          <li>Общайся в чатах игр и групп</li>
          <li>Прокачивай уровень, играя</li>
        </ul>
      </div>

      <div className="auth-card">
        <div className="tabs" role="tablist" aria-label="Вход или регистрация">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'tab tab-active' : 'tab'}
            onClick={() => setMode('login')}
          >
            Вход
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={mode === 'register' ? 'tab tab-active' : 'tab'}
            onClick={() => setMode('register')}
          >
            Регистрация
          </button>
        </div>
        {mode === 'login' ? <LoginForm /> : <RegisterForm />}
      </div>
    </div>
  )
}

function LoginForm() {
  const { setUser } = useAuth()
  const navigate = useNavigate()
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const { user } = await authApi.login(login, password)
      setUser(user)
      navigate(afterLoginPath(user), { replace: true })
    } catch (err) {
      setError(errorText(err, 'Не получилось войти'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <Field label="Email или ник">
        <input className="input" autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} required />
      </Field>
      <Field label="Пароль">
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </Field>
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Входим…' : 'Войти'}
      </button>
    </form>
  )
}

function useUsernameCheck(username: string) {
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    const value = username.trim().toLowerCase()
    if (value.length < 3) {
      setStatus(null)
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      authApi
        .usernameAvailable(value)
        .then((r) => !cancelled && setStatus({ ok: r.available, text: r.available ? 'Ник свободен' : (r.reason ?? 'Занят') }))
        .catch(() => !cancelled && setStatus(null))
    }, 400)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [username])

  return status
}

function RegisterForm() {
  const { setUser } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ email: '', username: '', password: '', passwordConfirm: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const usernameStatus = useUsernameCheck(form.username)

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [key]: e.target.value }))
    setErrors((errs) => ({ ...errs, [key]: '' }))
  }

  const checks = [
    { ok: form.password.length >= 8, text: 'от 8 символов' },
    { ok: /\p{L}/u.test(form.password), text: 'буквы' },
    { ok: /\d/.test(form.password), text: 'цифра' },
  ]
  const confirmMismatch = form.passwordConfirm.length > 0 && form.password !== form.passwordConfirm

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (form.password !== form.passwordConfirm) {
      setErrors({ passwordConfirm: 'Пароли не совпадают' })
      return
    }
    setBusy(true)
    setError('')
    try {
      const { user } = await authApi.register(form)
      setUser(user)
      navigate(afterLoginPath(user), { replace: true })
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fields)
        if (!Object.keys(err.fields).length) setError(err.message)
      } else {
        setError('Не получилось зарегистрироваться')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label="Email" error={errors.email}>
        <input className="input" type="email" autoComplete="email" value={form.email} onChange={set('email')} required />
      </Field>

      <Field
        label="Ник"
        error={errors.username || (usernameStatus && !usernameStatus.ok ? usernameStatus.text : undefined)}
        hint={usernameStatus?.ok ? <span className="ok">{usernameStatus.text}</span> : 'Латиница, цифры и _ — так тебя найдут другие игроки'}
      >
        <input
          className="input"
          autoComplete="username"
          value={form.username}
          onChange={set('username')}
          maxLength={20}
          required
        />
      </Field>

      <Field label="Пароль" error={errors.password}>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={form.password}
          onChange={set('password')}
          required
        />
        <span className="pw-checks">
          {checks.map((c) => (
            <span key={c.text} className={c.ok ? 'ok' : ''}>
              {c.ok ? '✓' : '·'} {c.text}
            </span>
          ))}
        </span>
      </Field>

      <Field label="Повтори пароль" error={errors.passwordConfirm || (confirmMismatch ? 'Пароли не совпадают' : undefined)}>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={form.passwordConfirm}
          onChange={set('passwordConfirm')}
          required
        />
      </Field>

      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="btn btn-primary btn-block" disabled={busy || !checks.every((c) => c.ok) || confirmMismatch}>
        {busy ? 'Создаём аккаунт…' : 'Создать аккаунт'}
      </button>
    </form>
  )
}
