import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { useEffect } from 'react'
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet'

export type LatLng = [number, number]

const pin = L.divIcon({ className: '', html: '<div class="pin pin-gold">★</div>', iconSize: [32, 32], iconAnchor: [16, 32] })

function Picker({ point, onPick }: { point: LatLng | null; onPick: (p: LatLng) => void }) {
  const map = useMap()
  // карта создаётся, пока окно ещё открывается, и считает свой размер нулевым — пересчитываем
  useEffect(() => {
    const timer = setTimeout(() => map.invalidateSize(), 100)
    return () => clearTimeout(timer)
  }, [map])
  // точку нашли по адресу — показываем её
  useEffect(() => {
    if (point) map.setView(point, Math.max(map.getZoom(), 15))
  }, [point, map])
  useMapEvents({ click: (e) => onPick([e.latlng.lat, e.latlng.lng]) })
  return null
}

// Маленькая карта в форме: клик ставит или передвигает точку
export function PointPicker({ center, point, onPick }: { center: LatLng; point: LatLng | null; onPick: (p: LatLng) => void }) {
  return (
    <div className="pick-map">
      <MapContainer center={point ?? center} zoom={13} className="map" scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Picker point={point} onPick={onPick} />
        {point && <Marker position={point} icon={pin} />}
      </MapContainer>
    </div>
  )
}
