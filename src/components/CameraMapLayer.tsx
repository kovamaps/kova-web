import mapboxgl, { type GeoJSONSource, type LayerSpecification, type Map as MapboxMap } from 'mapbox-gl'
import { useEffect, useRef } from 'react'
import { PIN_COLOR, PIN_GLYPH, PIN_PIXEL_RATIO, cameraPinId, drawCameraPin } from '../lib/cameraIcons'
import { cameraDate, cameraIndex, camerasIn, facing, limitLabel, type CameraIndex, type MapCamera } from '../lib/cameraTiles'
import { ensureStreetsProbe, isStandard, streetsSource } from '../lib/mapStyle'
import { onOwnTap } from '../lib/ownTaps'
import { TITLES, loadNYCCameras, nearNYC, type RoadCamera } from '../lib/roadCameras'

const SOURCE = 'kova-map-cameras'
const DOTS = 'kova-map-camera-dots'
export const PINS = 'kova-map-camera-pins'
/** Dots across a city, pins across a neighbourhood and limits on a street. New York's live cameras
 *  come with the rest: where pins crowd, the ones without room stay dots. */
export const CAMERA_ZOOM = { dots: 10.5, live: 11, pins: 12.3, limits: 14.5 }
const KINDS = ['fixedRadar', 'redLight', 'averageSpeed', 'enforcement', 'trafficCamera'] as const
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

type Shown = MapCamera | RoadCamera
const sourceOf = (c: Shown) => ('source' in c ? c.source : null)

function toFeatures(cameras: Shown[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: cameras.map((c) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
      properties: { id: c.id, kind: c.kind, limit: c.maxSpeedKph === undefined ? '' : (limitLabel(c as MapCamera) ?? '').replace(/ .*/, '') },
    })),
  }
}

/** The nearest named road in the map's own tiles, within 40 m: most cameras are mapped without one. */
export function streetAt(map: MapboxMap, at: { lat: number; lon: number }): string | null {
  const source = streetsSource(map)
  if (!source || !map.getSource(source)) return null
  const x = 111_320 * Math.cos((at.lat * Math.PI) / 180), y = 111_320
  let best = 40, name: string | null = null
  try {
    for (const f of map.querySourceFeatures(source, { sourceLayer: 'road', filter: ['has', 'name'] })) {
      const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : []
      for (const line of lines) for (let i = 1; i < line.length; i++) {
        const ax = (line[i - 1][0] - at.lon) * x, ay = (line[i - 1][1] - at.lat) * y, bx = (line[i][0] - at.lon) * x, by = (line[i][1] - at.lat) * y
        const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)))
        const d = Math.hypot(ax + t * dx, ay + t * dy)
        if (d < best) { best = d; name = String(f.properties?.name_en ?? f.properties?.name) }
      }
    }
  } catch { return null /* style mid-reload */ }
  return name
}

function line(className: string, text: string) {
  const el = document.createElement('div')
  el.className = className
  el.textContent = text
  return el
}

/** The pin's own badge, for the head of its card. */
function pinBadge(kind: MapCamera['kind']) {
  const el = document.createElement('i')
  el.style.background = PIN_COLOR[kind] ?? '#0a7aff'
  el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${PIN_GLYPH[kind] ?? ''}"/></svg>`
  return el
}
/** The limit as signs there have it: a white plate in the United States and Canada, a red ring elsewhere. */
export const signShape = (c: { lat: number; lon: number; mph?: boolean }): 'plate' | 'ring' => (c.lon < -50 && (c.mph || c.lat > 41.6) ? 'plate' : 'ring')

/** Who a card's facts are from, with what a licence asks to be said beside them. CC BY 4.0 wants the title,
 *  the licence and that the data was changed (docs/CAMERAS.md says how). */
const CREDITS: Partial<Record<MapCamera['source'], { by: string; title: string; url: string; licence: string; licenceUrl: string }>> = {
  'ACT Government': { by: 'ACT Government (Access Canberra)', title: 'Traffic speed camera locations', url: 'https://www.data.act.gov.au/d/426s-vdu4', licence: 'CC BY 4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/' },
}
function link(text: string, href: string, label: string) {
  const el = document.createElement('a')
  el.textContent = text
  el.href = href
  el.target = '_blank'
  el.rel = 'noopener noreferrer'
  el.setAttribute('aria-label', `${label} (opens in a new tab)`)
  return el
}
function sourceLine(source: MapCamera['source'], asOf: string | null) {
  const credit = CREDITS[source], date = asOf ? `, as of ${asOf}` : ''
  const el = line('camera-card-source', `© ${credit?.by ?? (source === 'OpenStreetMap' ? 'OpenStreetMap contributors' : source)}`)
  if (credit) el.append(', ', link(credit.title, credit.url, `${credit.title}, dataset by the ${source}`), `${date}. `, link(credit.licence, credit.licenceUrl, 'Creative Commons Attribution 4.0 licence'), '. Modified by Kova.')
  else el.append(date)
  return el
}

/** What a pin says when tapped: only what the data has. */
export function cameraCard(c: MapCamera, street: string | null, asOf: string | null): HTMLElement {
  const el = document.createElement('div')
  el.className = 'camera-card'
  el.setAttribute('role', 'group')
  el.setAttribute('aria-label', TITLES[c.kind])
  const head = document.createElement('div')
  head.className = 'camera-card-head'
  const title = document.createElement('div')
  title.append(line('camera-card-title', c.kind === 'fixedRadar' ? 'Speed Camera' : c.kind === 'averageSpeed' ? 'Average Speed Camera' : TITLES[c.kind]))
  const where = c.name ?? street
  if (where) title.append(line('camera-card-sub', where))
  head.append(pinBadge(c.kind), title)
  const limit = limitLabel(c)
  if (limit) {
    const plate = document.createElement('div')
    plate.className = `camera-limit ${signShape(c)}`
    plate.setAttribute('aria-label', `Limit ${limit}`)
    const [n, unit] = limit.split(' ')
    plate.append(line('n', n), line('u', unit))
    head.append(plate)
  }
  el.append(head)
  const facts = [c.headings.length ? facing(...c.headings) : null, c.name && street && !c.name.toLowerCase().includes(street.toLowerCase()) ? street : null].filter(Boolean)
  if (facts.length) el.append(line('camera-card-fact', facts.join(' · ')))
  // New York publishes its tickets, not its cameras: the corner is as near as they say.
  if (c.source === 'NYC Open Data') el.append(line('camera-card-note', / from .+ to /i.test(c.name ?? '') ? 'Placed mid-block: its tickets name only the stretch' : c.approx ? 'Placed at the closest match to the corner its tickets name' : 'Placed at the corner its tickets name'))
  el.append(sourceLine(c.source, asOf))
  return el
}

/** Speed, red-light, average-speed and other enforcement cameras wherever they are mapped, and New
 *  York's live traffic cameras (`webcams`), on the map while you look around. A drive has its own
 *  (RoadCamerasLayer). */
export function CameraMapLayer({ map, enabled, webcams: liveOn, dark, onOpenWebcam }: { map: MapboxMap; enabled: boolean; webcams: boolean; dark: boolean; onOpenWebcam: (camera: RoadCamera) => void }) {
  const open = useRef(onOpenWebcam)
  open.current = onOpenWebcam

  useEffect(() => {
    if (!enabled) return
    let generation = 0
    let live = true
    let shown = new Map<string, Shown>()
    let index: CameraIndex | null = null
    let taps = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    const popup = new mapboxgl.Popup({ offset: 16, closeButton: true, maxWidth: '280px', className: 'camera-popup' })
    void cameraIndex().then((i) => { index = i })

    const ensure = (): boolean => {
      try {
        if (!map.getStyle()) return false
        for (const k of KINDS) if (!map.hasImage(cameraPinId(k))) map.addImage(cameraPinId(k), drawCameraPin(k), { pixelRatio: PIN_PIXEL_RATIO })
        if (!map.getSource(SOURCE)) map.addSource(SOURCE, { type: 'geojson', data: toFeatures([...shown.values()]) })
        const slot = isStandard(map) ? { slot: 'top' } : {}
        if (!map.getLayer(DOTS)) map.addLayer({
          id: DOTS, type: 'circle', source: SOURCE, minzoom: CAMERA_ZOOM.dots, maxzoom: 15, ...slot,
          paint: {
            'circle-color': ['match', ['get', 'kind'], ...KINDS.flatMap((k) => [k, PIN_COLOR[k]!]), '#0a7aff'],
            'circle-radius': ['interpolate', ['linear'], ['zoom'], CAMERA_ZOOM.dots, 1.8, 13, 3.2], 'circle-stroke-color': dark ? '#1a1c26' : '#ffffff', 'circle-stroke-width': 1,
            'circle-opacity': ['interpolate', ['linear'], ['zoom'], CAMERA_ZOOM.dots, 0, CAMERA_ZOOM.dots + 0.4, 1], 'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], CAMERA_ZOOM.dots, 0, CAMERA_ZOOM.dots + 0.4, 1], 'circle-emissive-strength': 1,
          },
        } as unknown as LayerSpecification)
        if (!map.getLayer(PINS)) map.addLayer({
          id: PINS, type: 'symbol', source: SOURCE, minzoom: CAMERA_ZOOM.pins, ...slot,
          layout: {
            'icon-image': ['concat', 'kova-campin-', ['get', 'kind']], 'icon-size': ['interpolate', ['linear'], ['zoom'], CAMERA_ZOOM.pins, 0.66, 14, 0.82, 16, 1], 'icon-padding': 1,
            // Where pins crowd, a camera that fines comes before a live picture.
            'symbol-sort-key': ['match', ['get', 'kind'], 'trafficCamera', 2, 'enforcement', 1, 0],
            'text-field': ['step', ['zoom'], '', CAMERA_ZOOM.limits, ['get', 'limit']], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, 1.05], 'text-optional': true, 'text-padding': 0,
          },
          paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], CAMERA_ZOOM.pins, 0, CAMERA_ZOOM.pins + 0.25, 1], 'text-opacity': ['interpolate', ['linear'], ['zoom'], CAMERA_ZOOM.limits, 0, CAMERA_ZOOM.limits + 0.25, 1], 'icon-emissive-strength': 1, 'text-emissive-strength': 1, 'text-color': dark ? '#ffffff' : '#1d1d1f', 'text-halo-color': dark ? '#151a26' : '#ffffff', 'text-halo-width': 1.6 },
        } as unknown as LayerSpecification)
        return true
      } catch { return false /* style loading; style.load runs it again */ }
    }
    const draw = (cameras: Shown[]) => {
      shown = new Map(cameras.map((c) => [c.id, c]))
      if (ensure()) (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(toFeatures(cameras))
    }
    const refresh = async () => {
      const mine = ++generation
      clearTimeout(retry)
      const zoom = map.getZoom(), b = map.getBounds()
      if (!b || zoom < CAMERA_ZOOM.dots) { if (shown.size) draw([]); return }
      // A margin, so a small pan shows cameras already drawn.
      const dy = (b.getNorth() - b.getSouth()) / 4, dx = (b.getEast() - b.getWest()) / 4
      const box = { south: b.getSouth() - dy, west: b.getWest() - dx, north: b.getNorth() + dy, east: b.getEast() + dx }
      const c = map.getCenter()
      const [fixed, webcams] = await Promise.all([camerasIn(box), liveOn && zoom >= CAMERA_ZOOM.live && nearNYC(c.lat, c.lng) ? loadNYCCameras() : []])
      if (!live || mine !== generation) return
      // A file that failed is asked for again; until then what is drawn stays.
      if (!fixed) { retry = setTimeout(() => void refresh(), 31_000); return }
      const seen = (x: Shown) => x.lat >= box.south && x.lat <= box.north && x.lon >= box.west && x.lon <= box.east
      draw([...fixed.filter(seen), ...webcams.filter(seen)])
    }
    const run = () => void refresh()
    const styled = () => { ensure(); (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(shown.size ? toFeatures([...shown.values()]) : EMPTY) }
    const off = onOwnTap(map, PINS, ([f]) => {
      const c = shown.get(String(f.properties?.id))
      if (!c) return false
      if (c.kind === 'trafficCamera') { popup.remove(); open.current(c) }
      else if (sourceOf(c)) {
        const show = () => popup.setDOMContent(cameraCard(c as MapCamera, streetAt(map, c), cameraDate(index, (c as MapCamera).source)))
        const tap = ++taps
        popup.setLngLat([c.lon, c.lat])
        show()
        popup.addTo(map)
        // The street's name is in tiles that may load only now.
        if (!streetAt(map, c)) { ensureStreetsProbe(map); map.once('idle', () => { if (tap === taps && popup.isOpen() && streetAt(map, c)) show() }) }
      }
      return true
    })
    map.on('moveend', run)
    map.on('style.load', styled)
    ensure()
    run()
    return () => {
      live = false
      clearTimeout(retry)
      off()
      popup.remove()
      map.off('moveend', run)
      map.off('style.load', styled)
      try { for (const id of [PINS, DOTS]) if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(SOURCE)) map.removeSource(SOURCE) } catch { /* map gone */ }
    }
  }, [map, enabled, liveOn, dark])
  return null
}
