// Скользящее окно на один сокет. Возвращает false, если лимит превышен.
export function createRateLimiter(limit: number, windowMs: number) {
  let hits: number[] = []
  return () => {
    const now = Date.now()
    hits = hits.filter((t) => now - t < windowMs)
    if (hits.length >= limit) return false
    hits.push(now)
    return true
  }
}
