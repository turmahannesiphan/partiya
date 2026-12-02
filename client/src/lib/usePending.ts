import { useState } from 'react'

import { errorText } from './errors'

// Действие над одной карточкой: пока идёт запрос, её кнопки заблокированы, ошибка — в общий setError
export function usePending(setError: (msg: string) => void) {
  const [pendingId, setPendingId] = useState<number | null>(null)

  const run = async (id: number, failMessage: string, action: () => Promise<void>) => {
    setError('')
    setPendingId(id)
    try {
      await action()
    } catch (err) {
      setError(errorText(err, failMessage))
    } finally {
      setPendingId(null)
    }
  }

  return { pendingId, run }
}
