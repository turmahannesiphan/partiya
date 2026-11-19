import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { useEffect, useState, type FormEvent } from 'react'
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import { adminApi, ApiError, metaApi } from '../../api'
import type { AdminLocation, City, Location, LocationInput } from '../../api/types'
import { Field } from '../../components/Field'
import { Modal } from '../../components/Modal'

const KINDS: { id: Location['kind']; label: string }[] = [
  { id: 'anticafe', label: 'Антикафе' },
  { id: 'club', label: 'Клуб' },
  { id: 'bar', label: 'Бар' },
  { id: 'library', label: 'Библиотека' },
]
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.id, k.label])) as Record<Location['kind'], string>

const pin = L.divIcon({ className: '', html: '<div class="pin pin-gold">★</div>', iconSize: [32, 32], iconAnchor: [16, 32] })

export function LocationsTab() {
  const [items, setItems] = useState<AdminLocation[] | null>(null)
  const [cities, setCities] = useState<City[]>([])
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<AdminLocation | 'new' | null>(null)
  const [pendingId, setPendingId] = useState<number | null>(null)

  useEffect(() => {
    Promise.all([adminApi.locations(), metaApi.cities()])
      .then(([l, c]) => {
        setItems(l.locations)
        setCities(c.cities)
      })
      .catch(() => setError('Не удалось загрузить площадки'))
  }, [])

  const remove = async (l: AdminLocation) => {
    if (!window.confirm(`Удалить «${l.name}»? Игры на этой площадке останутся, но без места.`)) return
    setPendingId(l.id)
    try {
      await adminApi.deleteLocation(l.id)
      setItems((list) => list?.filter((x) => x.id !== l.id) ?? null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось удалить')
    } finally {
      setPendingId(null)
    }
  }

  return (
    <>
      <div className="admin-toolbar">
        <p className="muted">Клубы и антикафе на карте. Отмеченные звездой показываются как рекомендуемые.</p>
        <button className="btn btn-primary" disabled={!cities.length} onClick={() => setEditing('new')}>
          + Площадка
        </button>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {!items && !error && <p className="muted">Загружаем…</p>}
      {items?.length === 0 && <div className="empty-card">Площадок пока нет — добавь первую, и она появится на карте</div>}
      <div className="admin-list">
        {items?.map((l) => (
          <article key={l.id} className="admin-row">
            <div className="admin-row-body">
              <strong>
                {l.recommended && '★ '}
                {l.name}
              </strong>
              <div className="muted small">
                {KIND_LABEL[l.kind]} · {l.city.name}, {l.address}
              </div>
            </div>
            <div className="admin-row-actions">
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(l)}>
                Изменить
              </button>
              <button className="btn btn-danger btn-sm" disabled={pendingId === l.id} onClick={() => remove(l)}>
                Удалить
              </button>
            </div>
          </article>
        ))}
      </div>

      {editing && (
        <LocationModal
          location={editing === 'new' ? null : editing}
          cities={cities}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setItems((list) => [...(list ?? []).filter((x) => x.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)))
            setEditing(null)
          }}
        />
      )}
    </>
  )
}

function PickPoint({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  const map = useMap()
  // карта создаётся, пока окно ещё открывается, и считает свой размер нулевым — пересчитываем
  useEffect(() => {
    const timer = setTimeout(() => map.invalidateSize(), 100)
    return () => clearTimeout(timer)
  }, [map])
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) })
  return null
}

type Props = { location: AdminLocation | null; cities: City[]; onClose: () => void; onSaved: (l: AdminLocation) => void }

function LocationModal({ location, cities, onClose, onSaved }: Props) {
  const [form, setForm] = useState({
    name: location?.name ?? '',
    address: location?.address ?? '',
    kind: location?.kind ?? ('anticafe' as Location['kind']),
    description: location?.description ?? '',
    recommended: location?.recommended ?? false,
    cityId: location?.cityId ?? cities[0].id,
  })
  const [point, setPoint] = useState<[number, number] | null>(location ? [location.lat, location.lng] : null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const city = cities.find((c) => c.id === form.cityId) ?? cities[0]

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors(({ [key]: _old, ...rest }) => rest)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const found: Record<string, string> = {}
    if (form.name.trim().length < 2) found.name = 'Минимум 2 символа'
    if (form.address.trim().length < 3) found.address = 'Укажи адрес'
    if (!point) found.point = 'Нажми на карту, где находится площадка'
    setErrors(found)
    if (Object.keys(found).length || !point) return

    setBusy(true)
    const data: LocationInput = { ...form, lat: point[0], lng: point[1] }
    try {
      const res = location ? await adminApi.updateLocation(location.id, data) : await adminApi.createLocation(data)
      onSaved(res.location)
    } catch (err) {
      if (err instanceof ApiError) setErrors(Object.keys(err.fields).length ? err.fields : { _: err.message })
      else setErrors({ _: 'Нет связи с сервером' })
      setBusy(false)
    }
  }

  return (
    <Modal title={location ? 'Площадка' : 'Новая площадка'} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Название" error={errors.name}>
          <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={80} placeholder="Антикафе «Фишка»" />
        </Field>
        <div className="form-row">
          <Field label="Город" error={errors.cityId}>
            <select className="input" value={form.cityId} onChange={(e) => set('cityId', Number(e.target.value))}>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Тип" error={errors.kind}>
            <select className="input" value={form.kind} onChange={(e) => set('kind', e.target.value as Location['kind'])}>
              {KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Адрес" error={errors.address}>
          <input className="input" value={form.address} onChange={(e) => set('address', e.target.value)} maxLength={120} placeholder="пр. Абая, 52" />
        </Field>
        <Field label="Точка на карте" error={errors.point} hint={point ? 'Нажми в другое место, чтобы передвинуть' : 'Нажми на карту'}>
          <div className="pick-map">
            <MapContainer key={city.id} center={point ?? [city.lat, city.lng]} zoom={13} className="map" scrollWheelZoom>
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <PickPoint onPick={(lat, lng) => { setPoint([lat, lng]); setErrors(({ point: _p, ...rest }) => rest) }} />
              {point && <Marker position={point} icon={pin} />}
            </MapContainer>
          </div>
        </Field>
        <Field label="Описание" error={errors.description}>
          <textarea className="input" rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={500} placeholder="Сколько игр, есть ли кухня, цена часа" />
        </Field>
        <label className="check">
          <input type="checkbox" checked={form.recommended} onChange={(e) => set('recommended', e.target.checked)} /> Рекомендуемое место (золотая метка)
        </label>
        {errors._ && <div className="form-error" role="alert">{errors._}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Сохраняем…' : 'Сохранить'}
        </button>
      </form>
    </Modal>
  )
}
