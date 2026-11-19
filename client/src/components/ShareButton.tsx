import { useEffect, useState } from 'react'

// Копирует ссылку-приглашение; где буфер обмена недоступен — показывает ссылку, чтобы скопировать руками
export function ShareButton({ path, className = 'btn btn-ghost' }: { path: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle')
  const url = `${window.location.origin}${path}`

  useEffect(() => {
    if (state !== 'copied') return
    const timer = setTimeout(() => setState('idle'), 2000)
    return () => clearTimeout(timer)
  }, [state])

  const share = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setState('copied')
    } catch {
      setState('manual')
    }
  }

  if (state === 'manual') {
    return <input className="input share-input" readOnly value={url} aria-label="Ссылка-приглашение" onFocus={(e) => e.target.select()} autoFocus />
  }
  return (
    <button type="button" className={className} onClick={share}>
      {state === 'copied' ? 'Ссылка скопирована' : 'Пригласить'}
    </button>
  )
}
