import mapboxgl, { type GeoJSONSource, type LayerSpecification, type Map as MapboxMap } from 'mapbox-gl'
import { useEffect, useRef, useState } from 'react'
import { PIN_COLOR, PIN_PIXEL_RATIO, cameraPinId, drawCameraPin } from '../lib/cameraIcons'
import { LIVE_ZOOM, alongDrive, inBox, liveCamerasFor, nearest, type Box, type LiveCamera, type Shown } from '../lib/liveCameras'
import { isStandard } from '../lib/mapStyle'
import { onOwnTap } from '../lib/ownTaps'

const ALL = 'kova-live-cameras', PICKED = 'kova-live-camera-picks'
export const COUNTS = 'kova-live-camera-counts', DOTS = 'kova-live-camera-dots', PICKS = 'kova-live-camera-pins'
const NUMBERS = 'kova-live-camera-numbers'
const COLOR = PIN_COLOR.trafficCamera!

/** What the strip has to show. */
export interface LiveView {
  /** The few that have a picture in the strip and a mark on the map. */
  shown: Shown[]
  /** Every camera loaded, for the other ways a pole looks. */
  all: LiveCamera[]
  /** Those on the map, which go on with it while a picture holds the rest still. */
  dots: LiveCamera[]
  /** How many are in view, or on the drive. */
  count: number
  /** Too far out for pictures. */
  far: boolean
  /** On a drive: its own cameras are marked, and no others. */
  drive: boolean
  /** `missing`: a list could not be had, so fewer may show than there are. */
  state: 'loading' | 'ready' | 'missing'
}
const NOTHING: LiveView = { shown: [], all: [], dots: [], count: 0, far: false, drive: false, state: 'loading' }

const features = (cameras: LiveCamera[]): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection', features: cameras.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.lon, c.lat] }, properties: { id: c.id } })),
})

/** What can be seen of the map between the panel, the controls and the strip, and its middle. */
function seenOf(map: MapboxMap, left: number, below: number): { box: Box; centre: { lat: number; lon: number } } {
  const { clientWidth: w, clientHeight: h } = map.getContainer()
  const x0 = Math.min(left, w * 0.6), y1 = Math.max(h - below, h * 0.5)
  const corners = [[x0, 0], [w, 0], [w, y1], [x0, y1]].map(([x, y]) => map.unproject([x, y]))
  const lats = corners.map((c) => c.lat), lons = corners.map((c) => c.lng), m = map.unproject([(x0 + w) / 2, y1 / 2])
  return { box: { south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lons), east: Math.max(...lons) }, centre: { lat: m.lat, lon: m.lng } }
}

/** The live cameras to show for where the map is, or for a drive (`along`, in its order). Still while
 *  a picture is open (`held`), so that the next and previous stay what they were. */
export function useLiveView(map: MapboxMap | null, enabled: boolean, along: LiveCamera[] | null, alongState: LiveView['state'], left: number, below: number, held: boolean): LiveView {
  const [view, setView] = useState(NOTHING)
  const hold = useRef(held)
  hold.current = held
  useEffect(() => {
    if (!enabled) { setView(NOTHING); return }
    // A drive's own cameras need no map, which a browser without WebGL never has.
    if (along) { setView({ shown: alongDrive(along), all: along, dots: along, count: along.length, far: false, drive: true, state: along.length && alongState === 'loading' ? 'ready' : alongState }); return }
    if (!map) { setView(NOTHING); return }
    let live = true, turn = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      const mine = ++turn
      clearTimeout(retry)
      // The map has no size while the rest of the app loads; `sized` says when it has.
      if (!map.getContainer().clientWidth) return
      const zoom = map.getZoom()
      if (zoom < LIVE_ZOOM.counts) {
        if (hold.current) return
        setView({ ...NOTHING, far: true, state: 'ready' }); return }
      const { box, centre } = seenOf(map, left, below)
      const { cameras, missing } = await liveCamerasFor(box)
      if (!live || mine !== turn) return
      if (hold.current) { setView((v) => ({ ...v, dots: cameras, drive: false })); return }
      const far = zoom < LIVE_ZOOM.pictures
      setView({ shown: far ? [] : nearest(cameras, centre, box), all: cameras, dots: cameras, count: cameras.filter((c) => inBox(c, box)).length, far, drive: false, state: missing ? 'missing' : 'ready' })
      if (missing) retry = setTimeout(() => void refresh(), 31_000)
    }
    const run = () => void refresh()
    map.on('moveend', run)
    const sized = new ResizeObserver(run)
    sized.observe(map.getContainer())
    run()
    return () => { live = false; clearTimeout(retry); map.off('moveend', run); sized.disconnect() }
  }, [map, enabled, along, alongState, left, below, held])
  return view
}

/** Live cameras on the map, kept quiet: counts across a region, dots across a city, and a small mark only for
 *  the dozen whose pictures the strip has. The one that is open stands out. */
export function LiveCamerasLayer({ map, view, chosen, dark, onOpen }: { map: MapboxMap; view: LiveView; /** The one open, or pointed at in the strip. */ chosen: LiveCamera | null; dark: boolean; onOpen: (c: LiveCamera) => void }) {
  const open = useRef(onOpen)
  open.current = onOpen
  const now = useRef({ view, chosen })
  now.current = { view, chosen }

  useEffect(() => {
    const ensure = () => {
      try {
        if (!map.getStyle()) return
        const pin = cameraPinId('trafficCamera')
        if (!map.hasImage(pin)) map.addImage(pin, drawCameraPin('trafficCamera'), { pixelRatio: PIN_PIXEL_RATIO })
        if (!map.getSource(ALL)) map.addSource(ALL, { type: 'geojson', data: everyOne(now.current.view), cluster: true, clusterRadius: 64, clusterMaxZoom: LIVE_ZOOM.each - 1 })
        if (!map.getSource(PICKED)) map.addSource(PICKED, { type: 'geojson', data: picks(now.current) })
        const slot = isStandard(map) ? { slot: 'top' } : {}
        const paper = dark ? '#1f2430' : '#ffffff', ink = dark ? '#7fe0e4' : '#08696c'
        const add = (l: object) => { if (!map.getLayer((l as { id: string }).id)) map.addLayer({ ...l, ...slot } as unknown as LayerSpecification) }
        add({
          id: COUNTS, type: 'circle', source: ALL, minzoom: LIVE_ZOOM.counts, filter: ['has', 'point_count'],
          paint: { 'circle-color': paper, 'circle-opacity': 0.94, 'circle-radius': ['step', ['get', 'point_count'], 12, 25, 14, 100, 17], 'circle-stroke-color': COLOR, 'circle-stroke-width': 1.5, 'circle-emissive-strength': 1 },
        })
        add({
          id: NUMBERS, type: 'symbol', source: ALL, minzoom: LIVE_ZOOM.counts, filter: ['has', 'point_count'],
          layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': 12, 'text-allow-overlap': true, 'text-ignore-placement': true },
          paint: { 'text-color': ink, 'text-emissive-strength': 1 },
        })
        add({
          id: DOTS, type: 'circle', source: ALL, minzoom: LIVE_ZOOM.counts, filter: ['!', ['has', 'point_count']],
          paint: { 'circle-color': COLOR, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 2.4, 16, 4.5], 'circle-stroke-color': paper, 'circle-stroke-width': 1.25, 'circle-emissive-strength': 1 },
        })
        // Where marks crowd, the ones without room stay dots.
        add({ id: PICKS, type: 'symbol', source: PICKED, layout: { 'icon-image': pin, 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.62, 16, 0.82], 'icon-padding': 1 }, paint: { 'icon-emissive-strength': 1 } })
      } catch { /* style loading; style.load runs it again */ }
    }
    const find = (id: unknown) => [...now.current.view.all, ...now.current.view.dots, ...(now.current.chosen ? [now.current.chosen] : [])].find((c) => c.id === id)
    const openOne = ([f]: GeoJSON.Feature[]) => { const c = find(f.properties?.id); if (c) open.current(c); return !!c }
    const off = [
      onOwnTap(map, COUNTS, ([f]) => {
        const at = (f.geometry as GeoJSON.Point).coordinates as [number, number]
        ;(map.getSource(ALL) as GeoJSONSource).getClusterExpansionZoom(Number(f.properties?.cluster_id), (error, zoom) => { if (!error) map.easeTo({ center: at, zoom: Math.max(zoom ?? 0, map.getZoom() + 1) + 0.2 }) })
        return true
      }),
      onOwnTap(map, DOTS, openOne), onOwnTap(map, PICKS, openOne),
    ]
    map.on('style.load', ensure)
    ensure()
    return () => {
      for (const o of off) o()
      map.off('style.load', ensure)
      try { for (const id of [PICKS, DOTS, NUMBERS, COUNTS]) if (map.getLayer(id)) map.removeLayer(id); for (const id of [ALL, PICKED]) if (map.getSource(id)) map.removeSource(id) } catch { /* map gone */ }
    }
  }, [map, dark])

  // Only what changed is handed to the map: a pan within one agency's cameras leaves the dots as they are.
  const { dots, shown, drive } = view
  useEffect(() => { (sourceOf(map, ALL))?.setData(everyOne(view)) }, [map, drive, dots.length, dots[0]?.id, dots[dots.length - 1]?.id])
  useEffect(() => { (sourceOf(map, PICKED))?.setData(picks({ view, chosen })) }, [map, shown, chosen])
  // An element rather than a layer: nothing the map itself draws, a station's icon say, covers it.
  useEffect(() => {
    if (!chosen) return
    const el = document.createElement('div')
    el.className = 'live-marker'
    el.style.backgroundImage = `url(${pinURL()})`
    const marker = new mapboxgl.Marker({ element: el }).setLngLat([chosen.lon, chosen.lat]).addTo(map)
    el.setAttribute('aria-hidden', 'true')
    return () => { marker.remove() }
  }, [map, chosen])
  return null
}
const sourceOf = (map: MapboxMap, id: string) => { try { return map.getSource(id) as GeoJSONSource | undefined } catch { return undefined } }
const everyOne = (view: LiveView) => features(view.drive ? [] : view.dots)
const picks = ({ view, chosen }: { view: LiveView; chosen: LiveCamera | null }) => features(view.shown.map((s) => s.camera).filter((c) => c.id !== chosen?.id))

let pin: string | null = null
/** The mark's drawing as an address an element can show. */
function pinURL() {
  if (pin) return pin
  const image = drawCameraPin('trafficCamera'), canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  canvas.getContext('2d')!.putImageData(image, 0, 0)
  return (pin = canvas.toDataURL())
}

/** Brings a camera out from under the panels when its picture opens, and otherwise leaves the map alone. */
export function bringClear(map: MapboxMap, c: LiveCamera, left: number) {
  const { clientWidth: w, clientHeight: h } = map.getContainer(), p = map.project([c.lon, c.lat]), origin = map.getContainer().getBoundingClientRect()
  const dock = document.querySelector('.live-dock')?.getBoundingClientRect()
  const d = dock && { x0: dock.left - origin.left, x1: dock.right - origin.left, y0: dock.top - origin.top }
  const under = d && p.x > d.x0 - 24 && p.x < d.x1 + 24 && p.y > d.y0 - 30
  if (!under && p.x > left + 20 && p.x < w - 70 && p.y > 80 && p.y < h - 30) return
  // Beside a picture that leaves room there, or above one as wide as the screen.
  const wide = !d || d.x1 > w * 0.75
  const to = { x: wide ? (left + w) / 2 : (d.x1 + w) / 2, y: wide ? (80 + (d?.y0 ?? h)) / 2 : h / 2 }
  // By distance: the map keeps the padding of the route it last fitted, which moves what a centre means.
  map.panBy([p.x - to.x, p.y - to.y], { duration: 500 })
}
