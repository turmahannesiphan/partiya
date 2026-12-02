// фишки игроков; золотую --p3 не берём — белая буква на ней не читается
const COLORS = ['--p1', '--p2', '--p4', '--p5', '--p6', '--clay-ink', '--felt-ink', '--gold-ink'].map((v) => `var(${v})`)

function colorFor(name: string) {
  let hash = 0
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0
  return COLORS[Math.abs(hash) % COLORS.length]
}

// userId — показываем фото, если оно есть; version меняется после загрузки нового фото
type Props = { name: string; size?: number; online?: boolean; userId?: number; version?: number }

export function Avatar({ name, size = 40, online, userId, version }: Props) {
  return (
    <span className="avatar" style={{ width: size, height: size, background: colorFor(name), fontSize: size * 0.42 }}>
      {name.slice(0, 1).toUpperCase()}
      {userId && <img className="avatar-img" src={`/api/users/${userId}/avatar${version ? `?v=${version}` : ''}`} alt="" loading="lazy" />}
      {online && <span className="avatar-online" />}
    </span>
  )
}
