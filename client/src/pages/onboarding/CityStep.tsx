import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { meApi } from '../../api'
import { useAuth } from '../../auth/AuthContext'
import { CityPicker } from '../../components/Pickers'
import { errorText } from '../../lib/errors'
import { OnboardingLayout } from './OnboardingLayout'

export function CityStep() {
  const { user, setUser } = useAuth()
  const navigate = useNavigate()
  const [cityId, setCityId] = useState<number | null>(user?.city?.id ?? null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const next = async () => {
    if (!cityId) return
    setBusy(true)
    try {
      const res = await meApi.setCity(cityId)
      setUser(res.user)
      navigate('/onboarding/interests')
    } catch (err) {
      setError(errorText(err, 'Не удалось сохранить'))
      setBusy(false)
    }
  }

  return (
    <OnboardingLayout step={1}>
      <h1>Где играешь?</h1>
      <p className="muted">Покажем игры, игроков и клубы в твоём городе. Поменять можно потом в профиле.</p>
      <CityPicker value={cityId} onChange={setCityId} />
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="onboarding-actions">
        <button className="btn btn-primary" disabled={!cityId || busy} onClick={next}>
          Дальше
        </button>
      </div>
    </OnboardingLayout>
  )
}
