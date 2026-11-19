const LEVELS = [
  { xp: 0, title: 'Новичок' },
  { xp: 50, title: 'Любитель' },
  { xp: 150, title: 'Завсегдатай' },
  { xp: 300, title: 'Знаток' },
  { xp: 500, title: 'Стратег' },
  { xp: 800, title: 'Мастер настолок' },
  { xp: 1200, title: 'Гроссмейстер' },
]

export const XP_REWARDS = {
  onboarding: 10,
  createGame: 40,
  joinGame: 15,
  createGroup: 25,
  joinGroup: 5,
} as const

export type XpReason = keyof typeof XP_REWARDS

// Создать пустую игру или группу ничего не стоит, поэтому за создание платим
// ограниченное число раз в сутки — иначе опыт фармится за минуту
export const XP_DAILY_LIMITS: Partial<Record<XpReason, number>> = {
  createGame: 3,
  createGroup: 3,
}

// Уровень персонала не зависит от опыта. У админа он бесконечный —
// в JSON это null (Infinity не сериализуется), клиент рисует «∞»
const STAFF_LEVELS = {
  moderator: { level: 999, title: 'Модератор' },
  admin: { level: null, title: 'Администратор' },
} as const

export function levelInfo(xp: number, role = 'user'): {
  level: number | null
  title: string
  xp: number
  levelStartXp: number
  nextLevelXp: number | null
} {
  if (role === 'moderator' || role === 'admin') {
    return { ...STAFF_LEVELS[role], xp, levelStartXp: 0, nextLevelXp: null }
  }

  let idx = 0
  while (idx + 1 < LEVELS.length && xp >= LEVELS[idx + 1].xp) idx++

  const next = LEVELS[idx + 1]
  return {
    level: idx + 1,
    title: LEVELS[idx].title,
    xp,
    levelStartXp: LEVELS[idx].xp,
    nextLevelXp: next ? next.xp : null,
  }
}
