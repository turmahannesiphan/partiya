import { useEffect, useState } from 'react'

import { metaApi } from '../api'
import type { City, Interest } from '../api/types'

export function CityPicker({ value, onChange }: { value: number | null; onChange: (id: number) => void }) {
  const [cities, setCities] = useState<City[]>([])
  const [q, setQ] = useState('')

  useEffect(() => {
    metaApi.cities().then((r) => setCities(r.cities)).catch(console.error)
  }, [])

  const filtered = cities.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()))

  return (
    <div className="picker">
      <input className="input" type="search" placeholder="Поиск города" aria-label="Поиск города" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="city-grid">
        {filtered.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`chip chip-lg ${value === c.id ? 'chip-active' : ''}`}
            onClick={() => onChange(c.id)}
          >
            {c.name}
          </button>
        ))}
        {cities.length > 0 && filtered.length === 0 && <p className="muted">Такого города пока нет — скоро добавим</p>}
      </div>
    </div>
  )
}

export function InterestPicker({ value, onChange }: { value: number[]; onChange: (ids: number[]) => void }) {
  const [interests, setInterests] = useState<Interest[]>([])

  useEffect(() => {
    metaApi.interests().then((r) => setInterests(r.interests)).catch(console.error)
  }, [])

  const toggle = (id: number) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])

  return (
    <div className="chips">
      {interests.map((i) => (
        <button
          key={i.id}
          type="button"
          className={`chip chip-lg ${value.includes(i.id) ? 'chip-active' : ''}`}
          onClick={() => toggle(i.id)}
          aria-pressed={value.includes(i.id)}
        >
          {i.name}
        </button>
      ))}
    </div>
  )
}
