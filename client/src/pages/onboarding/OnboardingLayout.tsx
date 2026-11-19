import type { ReactNode } from 'react'

const STEPS = ['Аккаунт', 'Город', 'Интересы', 'Знакомство']

export function OnboardingLayout({ step, children }: { step: number; children: ReactNode }) {
  return (
    <div className="onboarding">
      <div className="brand">
        <img src="/favicon.svg" alt="" width={32} height={32} />
        <span>Партия</span>
      </div>
      <ol className="steps">
        {STEPS.map((name, i) => (
          <li key={name} className={i < step ? 'step-done' : i === step ? 'step-current' : ''}>
            <span className="step-dot">{i < step ? '✓' : i + 1}</span>
            <span className="step-name">{name}</span>
          </li>
        ))}
      </ol>
      <div className="onboarding-card">{children}</div>
    </div>
  )
}
