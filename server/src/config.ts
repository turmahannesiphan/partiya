import 'dotenv/config'

const env = process.env.NODE_ENV ?? 'development'

export const config = {
  port: Number(process.env.PORT ?? 4000),
  isProd: env === 'production',
  isTest: env === 'test',
  // через запятую, если фронтов несколько
  // на Render адрес сайта приходит сам в RENDER_EXTERNAL_URL
  clientOrigins: (process.env.CLIENT_ORIGIN ?? process.env.RENDER_EXTERNAL_URL ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  // Сколько прокси стоит перед сервером (nginx, балансировщик). Без прокси — 0:
  // иначе клиент сам пишет X-Forwarded-For и обходит rate limit на логин
  trustProxyHops: Number(process.env.TRUST_PROXY ?? 0),
  sessionTtlMs: 30 * 24 * 60 * 60 * 1000,
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS ?? 12),
}

export function isAllowedOrigin(origin: string | undefined) {
  return !!origin && config.clientOrigins.includes(origin)
}
