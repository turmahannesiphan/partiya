import type { ReactNode } from 'react'

type Props = {
  label: string
  error?: string
  hint?: ReactNode
  children: ReactNode
}

export function Field({ label, error, hint, children }: Props) {
  return (
    <label className={`field ${error ? 'field-error' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-msg">{error}</span> : hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}
