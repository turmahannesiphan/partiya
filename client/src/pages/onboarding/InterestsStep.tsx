import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { meApi } from '../../api'
import { useAuth } from '../../auth/AuthContext'
import { InterestPicker } from '../../components/Pickers'
import { errorText } from '../../lib/errors'
import { OnboardingLayout } from './OnboardingLayout'

export function InterestsStep() {
  const { user, setUser } = useAuth()
  const navigate = useNavigate()
  const [ids, setIds] = useState<number[]>(user?.interests.map((i) => i.id) ?? [])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const next = async () => {
    setBusy(true)
    try {
      const res = await meApi.setInterests(ids)
      setUser(res.user)
      navigate('/onboarding/tutorial')
    } catch (err) {
      setError(errorText(err, 'Не удалось сохранить'))
      setBusy(false)
    }
  }

  return (
    <OnboardingLayout step={2}>
      <h1>Во что любишь играть?</h1>
      <p className="muted">Отметь до 12 жанров — по ним подберём игроков и группы.</p>
      <InterestPicker value={ids} onChange={setIds} />
      {ids.length > 12 && <div className="form-error" role="alert">Можно выбрать не больше 12 — сними лишние</div>}
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="onboarding-actions">
        <button className="btn btn-ghost" onClick={() => navigate('/onboarding/city')}>
          Назад
        </button>
        <button className="btn btn-primary" disabled={ids.length === 0 || ids.length > 12 || busy} onClick={next}>
          Дальше · {ids.length}
        </button>
      </div>
    </OnboardingLayout>
  )
}
