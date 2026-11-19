// Четыре мипла цветов игроков сходятся к кубику — картинка для страницы входа
const MEEPLE =
  'M20 0a10 10 0 0 1 6.5 17.6l11.5 5.5c2.6 1.2 2.4 5-.4 5.5l-6.6.9L35 46H24l-4-8.5L16 46H5l4-16.5-6.6-.9c-2.8-.5-3-4.3-.4-5.5l11.5-5.5A10 10 0 0 1 20 0z'

const PLAYERS = [
  { x: 18, fill: '#2f55d4', edge: '#1f3a9e' },
  { x: 78, fill: '#e0443a', edge: '#b42318' },
  { x: 218, fill: '#f5b800', edge: '#b88a00' },
  { x: 278, fill: '#1e9e6a', edge: '#13704a' },
]

export function TableScene() {
  return (
    <svg className="table-scene" viewBox="0 0 340 92" role="img" aria-label="Четыре игрока за столом и кубик">
      <rect x="0" y="84" width="340" height="8" rx="4" fill="#d8dce7" />
      {PLAYERS.map((p, i) => (
        <g key={p.x} className="table-meeple" style={{ animationDelay: `${i * 90}ms` }} transform={`translate(${p.x} 34)`}>
          <path d={MEEPLE} transform="translate(0 4)" fill={p.edge} />
          <path d={MEEPLE} fill={p.fill} />
        </g>
      ))}
      <g className="table-die" transform="translate(146 26)">
        <rect x="0" y="6" width="48" height="48" rx="10" fill="#b9bfd0" />
        <rect x="0" y="0" width="48" height="48" rx="10" fill="#fff" stroke="#d8dce7" />
        {[
          [14, 14],
          [34, 14],
          [24, 24],
          [14, 34],
          [34, 34],
        ].map(([cx, cy]) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="4.2" fill="#1d2b55" />
        ))}
      </g>
    </svg>
  )
}
