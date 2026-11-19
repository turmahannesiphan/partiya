// Ссылка-приглашение, открытая без входа: запоминаем её и возвращаем туда после входа или онбординга
const KEY = 'partiya:return-to'
const INVITE_PATH = /^\/(groups|games|people)\/[^/]+$/

export function rememberReturn(path: string) {
  if (!INVITE_PATH.test(path)) return
  try {
    sessionStorage.setItem(KEY, path)
  } catch {
    // приватный режим — просто не вернём
  }
}

export function peekReturn(): string | null {
  try {
    return sessionStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function clearReturn() {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // нечего чистить
  }
}
