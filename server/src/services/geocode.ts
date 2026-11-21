import { config } from '../config'

type Point = { lat: number; lng: number }
type Area = { lat: number; lng: number }

// Адрес → точка через Nominatim (поиск OpenStreetMap). Их правила: не чаще раза в секунду,
// с понятным User-Agent и с кешем — поэтому запросы идут по очереди и запоминаются
const cache = new Map<string, Point | null>()
let queue: Promise<unknown> = Promise.resolve()
const MIN_GAP_MS = 1100

async function search(query: string, area: Area): Promise<Point | null> {
  // ищем только в окрестностях города, иначе «Абая 52» найдётся в другом городе
  const box = [area.lng - 0.35, area.lat + 0.25, area.lng + 0.35, area.lat - 0.25].join(',')
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.search = new URLSearchParams({ q: query, format: 'jsonv2', limit: '1', countrycodes: 'kz', viewbox: box, bounded: '1', 'accept-language': 'ru' }).toString()

  const res = await fetch(url, {
    headers: { 'User-Agent': `Partiya/1.0 (${config.clientOrigins[0] ?? 'board games meetup'})` },
    signal: AbortSignal.timeout(5000),
  })
  if (!res.ok) return null
  const [hit] = (await res.json()) as { lat: string; lon: string }[]
  return hit ? { lat: Number(hit.lat), lng: Number(hit.lon) } : null
}

// сокращения, которые поиск не понимает: «пр. Абылай хана» находится только как «проспект …»
const ABBREVIATIONS: [RegExp, string][] = [
  [/(^|[\s,])пр-?т?\.?(?=\s)/giu, '$1проспект'],
  [/(^|[\s,])ул\.?(?=\s)/giu, '$1улица'],
  [/(^|[\s,])мкр-?н?\.?(?=\s)/giu, '$1микрорайон'],
  [/(^|[\s,])д\.\s*(?=\d)/giu, '$1'],
]

function normalize(text: string) {
  return ABBREVIATIONS.reduce((t, [re, to]) => t.replace(re, to), text).replace(/\s+/g, ' ').trim()
}

export async function geocode(place: string, area: Area): Promise<Point | null> {
  const text = normalize(place)
  if (!text || config.isTest) return null
  const key = `${area.lat},${area.lng}|${text.toLowerCase()}`
  if (cache.has(key)) return cache.get(key)!

  // «PlatformA, пр. Абылай хана, 125»: название заведения поиск часто не знает,
  // тогда пробуем то, что после первой запятой — обычно это сам адрес
  const variants = [text]
  const comma = text.indexOf(',')
  if (comma > 0 && comma < text.length - 1) variants.push(text.slice(comma + 1).trim())

  const run = queue.then(async () => {
    for (const v of variants) {
      const started = Date.now()
      const point = await search(v, area).catch(() => null)
      await new Promise((r) => setTimeout(r, Math.max(0, MIN_GAP_MS - (Date.now() - started))))
      if (point) return point
    }
    return null
  })
  queue = run.catch(() => null)
  const point = await run
  if (cache.size > 2000) cache.clear()
  cache.set(key, point)
  return point
}
