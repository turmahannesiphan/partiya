// Четыре мипла цветов игроков сходятся к кубику — картинка для страницы входа
const MEEPLE =
  'M20 0a10 10 0 0 1 6.5 17.6l11.5 5.5c2.6 1.2 2.4 5-.4 5.5l-6.6.9L35 46H24l-4-8.5L16 46H5l4-16.5-6.6-.9c-2.8-.5-3-4.3-.4-5.5l11.5-5.5A10 10 0 0 1 20 0z'

const PLAYERS = [
  { x: 18, fill: '#127a5b', edge: '#0b5a43' },
  { x: 78, fill: '#c2502f', edge: '#8f3a1e' },
  { x: 218, fill: '#e8ad2e', edge: '#b07f12' },
  { x: 278, fill: '#7a4e9a', edge: '#573770' },
]

export function TableScene() {
  return (
    <svg className="table-scene" viewBox="0 0 340 92" role="img" aria-label="Четыре игрока за столом и кубик">
      <rect x="0" y="84" width="340" height="8" rx="4" fill="#e3d7c5" />
      {PLAYERS.map((p, i) => (
        <g key={p.x} className="table-meeple" style={{ animationDelay: `${i * 90}ms` }} transform={`translate(${p.x} 34)`}>
          <path d={MEEPLE} transform="translate(0 4)" fill={p.edge} />
          <path d={MEEPLE} fill={p.fill} />
        </g>
      ))}
      <g className="table-die" transform="translate(146 26)">
        <rect x="0" y="6" width="48" height="48" rx="10" fill="#cdbda6" />
        <rect x="0" y="0" width="48" height="48" rx="10" fill="#fffcf7" stroke="#e3d7c5" />
        {[
          [14, 14],
          [34, 14],
          [24, 24],
          [14, 34],
          [34, 34],
        ].map(([cx, cy]) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="4.2" fill="#26221e" />
        ))}
      </g>
    </svg>
  )
}
