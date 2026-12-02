import { type ReactNode,useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { meApi, metaApi } from '../../api'
import type { Location } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { errorText } from '../../lib/errors'
import { peekReturn } from '../../lib/returnTo'
import { OnboardingLayout } from './OnboardingLayout'

const LEVELS_INFO = [
  ['Создать игру', '+40 xp'],
  ['Создать группу', '+25 xp'],
  ['Вступить в игру', '+15 xp'],
  ['Вступить в группу', '+5 xp'],
]

const KIND_LABEL: Record<Location['kind'], string> = {
  club: 'Клуб',
  anticafe: 'Антикафе',
  bar: 'Бар',
  library: 'Библиотека',
}

export function TutorialStep() {
  const { user, setUser } = useAuth()
  const navigate = useNavigate()
  const [slide, setSlide] = useState(0)
  const [locations, setLocations] = useState<Location[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    metaApi
      .locations()
      .then((r) => setLocations(r.locations.filter((l) => l.recommended)))
      .catch(console.error)
  }, [])

  const slides: { icon: string; title: string; body: ReactNode }[] = [
    {
      icon: '💬',
      title: 'Чаты',
      body: (
        <>
          <p>Личные сообщения, чаты групп и отдельный чат для каждой игры. Всё приходит мгновенно.</p>
          <ul className="tutor-list">
            <li><b>✓</b> — сообщение доставлено, <b>✓✓</b> — его прочитали</li>
            <li>Видно, кто сейчас печатает и кто в сети</li>
            <li>Пропала сеть? Сообщения подождут и уйдут сами, когда связь вернётся</li>
          </ul>
        </>
      ),
    },
    {
      icon: '🗺',
      title: 'Карта',
      body: (
        <>
          <p>На карте твоего города — клубы, антикафе и ближайшие игры.</p>
          <ul className="tutor-list">
            <li><span className="dot dot-gold" /> золотые метки — рекомендуемые места</li>
            <li><span className="dot dot-plain" /> обычные — остальные площадки</li>
            <li><span className="dot dot-green" /> зелёные — игры с выбранной площадкой, к которым можно присоединиться</li>
          </ul>
        </>
      ),
    },
    {
      icon: '⭐',
      title: 'Уровни',
      body: (
        <>
          <p>За активность ты получаешь опыт и растёшь от «Новичка» до «Гроссмейстера». Уровень виден другим игрокам рядом с ником.</p>
          <ul className="tutor-list tutor-xp">
            {LEVELS_INFO.map(([what, xp]) => (
              <li key={what}>
                {what} <b>{xp}</b>
              </li>
            ))}
          </ul>
        </>
      ),
    },
    {
      icon: '👥',
      title: 'Группы',
      body: (
        <>
          <p>Группа — это сообщество с общим чатом: «Евроигры по средам», «D&D в Алматы», «Пати-игры для новичков».</p>
          <p>Во вкладке «Группы» нажми <b>«Создать группу»</b>, придумай название и описание — и зови людей.</p>
        </>
      ),
    },
    {
      icon: '🎲',
      title: 'Игры',
      body: (
        <>
          <p>Игра — это конкретная встреча: что играем, когда, где и сколько мест.</p>
          <p>
            Во вкладке «Игры» нажми <b>«Создать игру»</b>, выбери место из списка локаций и время. У игры сразу появится
            свой чат, а желающие смогут вступить, пока есть места.
          </p>
        </>
      ),
    },
    {
      icon: '📍',
      title: `Куда сходить${user?.city ? ` в городе ${user.city.name}` : ''}`,
      body:
        locations.length > 0 ? (
          <ul className="tutor-locations">
            {locations.map((l) => (
              <li key={l.id}>
                <div>
                  <strong>{l.name}</strong>
                  <span className="tag">{KIND_LABEL[l.kind]}</span>
                </div>
                <span className="muted">{l.address}{l.rating ? ` · ★ ${l.rating.toFixed(1)}` : ''}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>Площадок в твоём городе пока нет. Можно создать игру со своим адресом и договориться в её чате.</p>
        ),
    },
  ]

  const isLast = slide === slides.length - 1
  const current = slides[slide]

  const finish = async () => {
    setBusy(true)
    try {
      const res = await meApi.completeOnboarding()
      setUser(res.user)
      navigate(peekReturn() ?? '/games', { replace: true })
    } catch (err) {
      setError(errorText(err, 'Не удалось завершить'))
      setBusy(false)
    }
  }

  return (
    <OnboardingLayout step={3}>
      <div className="tutor">
        <div className="tutor-icon" aria-hidden>{current.icon}</div>
        <h1>{current.title}</h1>
        <div className="tutor-body">{current.body}</div>
      </div>

      <div className="tutor-dots">
        {slides.map((s, i) => (
          <button
            key={s.title}
            className={i === slide ? 'active' : ''}
            onClick={() => setSlide(i)}
            aria-label={`Слайд ${i + 1}`}
          />
        ))}
      </div>

      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="onboarding-actions">
        {slide > 0 ? (
          <button className="btn btn-ghost" onClick={() => setSlide((s) => s - 1)}>
            Назад
          </button>
        ) : (
          <button className="btn btn-ghost" onClick={finish} disabled={busy}>
            Пропустить
          </button>
        )}
        {isLast ? (
          <button className="btn btn-primary" onClick={finish} disabled={busy}>
            Начать играть
          </button>
        ) : (
          <button className="btn btn-primary" onClick={() => setSlide((s) => s + 1)}>
            Дальше
          </button>
        )}
      </div>
    </OnboardingLayout>
  )
}
