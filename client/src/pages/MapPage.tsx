import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { useEffect, useMemo, useState } from 'react'
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet'
import { Link } from 'react-router-dom'
import { gamesApi, metaApi } from '../api'
import type { City, Game, Location } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { formatGameDate } from '../lib/format'

// divIcon вместо стандартных картинок leaflet — они ломаются при сборке Vite
const icon = (cls: string, label: string) =>
  L.divIcon({ className: '', html: `<div class="pin ${cls}">${label}</div>`, iconSize: [32, 32], iconAnchor: [16, 32], popupAnchor: [0, -30] })

const icons = {
  recommended: icon('pin-gold', '★'),
  location: icon('pin-plain', '●'),
  game: icon('pin-green', '🎲'),
}

function FlyTo({ target }: { target: [number, number] | null }) {
  const map = useMap()
  useEffect(() => {
    if (!target) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) map.setView(target, 16)
    else map.flyTo(target, 16, { duration: 0.6 })
  }, [target, map])
  return null
}

export function MapPage() {
  const { user } = useAuth()
  const [city, setCity] = useState<City | null>(null)
  const [locations, setLocations] = useState<Location[]>([])
  const [games, setGames] = useState<Game[]>([])
  const [focus, setFocus] = useState<[number, number] | null>(null)
  const [filter, setFilter] = useState<'all' | 'recommended' | 'games'>('all')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let stale = false
    setError('')
    metaApi
      .cities()
      .then((r) => !stale && setCity(r.cities.find((c) => c.id === user?.city?.id) ?? r.cities[0] ?? null))
      .catch(() => !stale && setError('Не удалось загрузить карту'))
    // места и игры не критичны: без них карта всё равно откроется
    metaApi.locations().then((r) => !stale && setLocations(r.locations)).catch(console.error)
    gamesApi.list().then((r) => !stale && setGames(r.games)).catch(console.error)
    return () => {
      stale = true
    }
  }, [user?.city?.id, attempt])

  const gamesWithPlace = useMemo(() => games.filter((g) => g.location), [games])
  const visibleLocations = filter === 'games' ? [] : filter === 'recommended' ? locations.filter((l) => l.recommended) : locations
  const visibleGames = filter === 'all' || filter === 'games' ? gamesWithPlace : []

  if (error) {
    return (
      <div className="page">
        <div className="form-error" role="alert">{error}</div>
        <button className="btn btn-ghost" onClick={() => setAttempt((n) => n + 1)}>
          Повторить
        </button>
      </div>
    )
  }
  if (!city) return <div className="page">Загружаем карту…</div>

  return (
    <div className="map-page">
      <div className="map-side">
        <h1>Карта · {city.name}</h1>
        <div className="chips">
          {(['all', 'recommended', 'games'] as const).map((f) => (
            <button key={f} className={`chip ${filter === f ? 'chip-active' : ''}`} onClick={() => setFilter(f)}>
              {f === 'all' ? 'Всё' : f === 'recommended' ? 'Рекомендуем' : 'Игры'}
            </button>
          ))}
        </div>

        <ul className="map-list">
          {visibleGames.map((g) => (
            <li key={`g${g.id}`}>
              <button onClick={() => setFocus([g.location!.lat, g.location!.lng])}>
                <span className="dot dot-green" />
                <span>
                  <strong>{g.title}</strong>
                  <span className="muted">{formatGameDate(g.startsAt)} · {g.location!.name}</span>
                </span>
              </button>
            </li>
          ))}
          {visibleLocations.map((l) => (
            <li key={`l${l.id}`}>
              <button onClick={() => setFocus([l.lat, l.lng])}>
                <span className={`dot ${l.recommended ? 'dot-gold' : 'dot-plain'}`} />
                <span>
                  <strong>{l.name}</strong>
                  <span className="muted">{l.address}</span>
                </span>
              </button>
            </li>
          ))}
          {visibleGames.length + visibleLocations.length === 0 && (
            <li className="muted">
              На карте только игры в площадках из списка, а их в городе пока нет. Игры со своим адресом — в разделе{' '}
              <Link to="/games">«Игры»</Link>.
            </li>
          )}
        </ul>
      </div>

      <MapContainer key={city.id} center={[city.lat, city.lng]} zoom={13} className="map" scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FlyTo target={focus} />

        {visibleLocations.map((l) => (
          <Marker key={`l${l.id}`} position={[l.lat, l.lng]} icon={l.recommended ? icons.recommended : icons.location}>
            <Popup>
              <strong>{l.name}</strong>
              {l.recommended && <span className="tag tag-gold">рекомендуем</span>}
              <div>{l.address}</div>
              {l.rating && <div>★ {l.rating.toFixed(1)}</div>}
              <p>{l.description}</p>
            </Popup>
          </Marker>
        ))}

        {visibleGames.map((g) => (
          <Marker key={`g${g.id}`} position={[g.location!.lat, g.location!.lng]} icon={icons.game} zIndexOffset={500}>
            <Popup>
              <strong>{g.title}</strong>
              {g.gameName && <div>{g.gameName}</div>}
              <div>{formatGameDate(g.startsAt)}</div>
              <div>{g.location!.name}</div>
              <div>
                Игроков: {g.playersCount}/{g.maxPlayers}
              </div>
              <Link to={`/games#game-${g.id}`}>Подробнее →</Link>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  )
}
