const timeFmt = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' })
const dayFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' })
const dayYearFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
const shortDateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' })
const gameFmt = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export const formatTime = (iso: string) => timeFmt.format(new Date(iso))

export function formatDay(iso: string) {
  const d = new Date(iso)
  const diff = (startOfDay(new Date()) - startOfDay(d)) / 86_400_000
  if (diff === 0) return 'Сегодня'
  if (diff === 1) return 'Вчера'
  return d.getFullYear() === new Date().getFullYear() ? dayFmt.format(d) : dayYearFmt.format(d)
}

// для списка чатов: сегодня — время, раньше — дата
export function formatShort(iso: string) {
  const d = new Date(iso)
  return startOfDay(d) === startOfDay(new Date()) ? timeFmt.format(d) : shortDateFmt.format(d)
}

export const formatGameDate = (iso: string) => gameFmt.format(new Date(iso))

export function plural(n: number, one: string, few: string, many: string) {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few
  return many
}

const monthShortFmt = new Intl.DateTimeFormat('ru-RU', { month: 'short' })
const weekdayFmt = new Intl.DateTimeFormat('ru-RU', { weekday: 'long' })

// для «корешка» карточки игры: крупное число, месяц, день недели и время
export function gameDateParts(iso: string) {
  const d = new Date(iso)
  const days = Math.round((startOfDay(d) - startOfDay(new Date())) / 86_400_000)
  const relative = days === 0 ? 'Сегодня' : days === 1 ? 'Завтра' : days === 2 ? 'Послезавтра' : null
  return {
    day: d.getDate(),
    month: monthShortFmt.format(d).replace('.', ''),
    weekday: relative ?? weekdayFmt.format(d).replace(/^./, (c) => c.toUpperCase()),
    time: timeFmt.format(d),
    soon: days >= 0 && days <= 1,
  }
}
