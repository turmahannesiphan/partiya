// цвета фишек игроков; на всех белая буква читается (контраст ≥ 4.5:1)
const COLORS = ['#127a5b', '#c2502f', '#7a4e9a', '#23809c', '#4a4239', '#a8401f', '#0e6b4f', '#8a5a14']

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
