import type { Level } from '../api/types'

// null — бесконечный уровень администратора
const show = (level: number | null) => (level === null ? '∞' : String(level))

export function LevelBadge({ level }: { level: number | null }) {
  const staff = level === null || level >= 999
  return (
    <span className={`level-badge ${staff ? 'level-badge-staff' : ''}`} title={`Уровень ${show(level)}`}>
      ур. {show(level)}
    </span>
  )
}

export function LevelProgress({ level }: { level: Level }) {
  // у персонала уровень не от опыта — полоса всегда полная
  const capped = level.nextLevelXp === null
  const span = capped ? 1 : level.nextLevelXp! - level.levelStartXp
  const done = capped ? 1 : level.xp - level.levelStartXp
  const percent = Math.min(100, Math.round((done / span) * 100))

  return (
    <div className="level-progress">
      <div className="level-progress-head">
        <strong>
          {show(level.level)} · {level.title}
        </strong>
        <span>{capped ? `${level.xp} xp · максимум` : `${level.xp} / ${level.nextLevelXp} xp`}</span>
      </div>
      <div className="level-progress-bar">
        <div style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}
