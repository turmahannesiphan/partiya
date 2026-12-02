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

// Окно на ключ (IP) — для подключений, у которых ещё нет своего сокета
export function createKeyedLimiter(limit: number, windowMs: number) {
  const windows = new Map<string, { count: number; resetAt: number }>()
  return (key: string) => {
    const now = Date.now()
    if (windows.size > 10_000) {
      for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k)
    }
    const w = windows.get(key)
    if (!w || w.resetAt <= now) {
      windows.set(key, { count: 1, resetAt: now + windowMs })
      return true
    }
    w.count++
    return w.count <= limit
  }
}
