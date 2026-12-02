import { useEffect, useRef, useState } from 'react'

import type { Me } from '../api/types'

type Toast = { key: number; title: string; text: string }

// Сравниваем профиль с прошлым: вырос опыт — короткая плашка, вырос уровень — поздравление
export function XpToast({ user }: { user: Me }) {
  const prev = useRef({ id: user.id, xp: user.level.xp, level: user.level.level })
  const [toast, setToast] = useState<Toast | null>(null)

  useEffect(() => {
    const p = prev.current
    prev.current = { id: user.id, xp: user.level.xp, level: user.level.level }
    if (p.id !== user.id || user.level.xp <= p.xp) return

    const gained = user.level.xp - p.xp
    const levelUp = user.level.level !== null && p.level !== null && user.level.level > p.level
    setToast({
      key: Date.now(),
      title: levelUp ? `Новый уровень — ${user.level.level}!` : `+${gained} опыта`,
      text: levelUp ? `Теперь ты «${user.level.title}»` : nextText(user),
    })
  }, [user])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 4500)
    return () => clearTimeout(timer)
  }, [toast])

  if (!toast) return null
  return (
    <div className="toast" role="status" key={toast.key} onClick={() => setToast(null)}>
      <strong>{toast.title}</strong>
      <span>{toast.text}</span>
    </div>
  )
}

function nextText(user: Me) {
  const { nextLevelXp, xp } = user.level
  return nextLevelXp === null ? 'Максимальный уровень' : `До следующего уровня ${nextLevelXp - xp}`
}
