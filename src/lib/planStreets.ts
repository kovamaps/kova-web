// Street names, house numbers and the names of water stay off a floor plan. Mapbox Standard always draws
// its own over every layer an app can add, and over any `clip` layer's reach too, but it can be told to draw none
// (`setPlanOver`). While a plan shows, ours stand in for them: the same names, written the same way,
// under the plan, and with a `clip` layer that takes them off the ground the plan covers. Names of towns
// and neighbourhoods need none: Standard stops writing them at zoom 15, before a plan shows.
import type { GeoJSONSource, LayerSpecification, Map as MapboxMap } from 'mapbox-gl'
import { PLAN_FADE } from './airportFloors'
import { isStandard, streetsSource } from './mapStyle'

export const PLAN_CLIP = 'kova-plan-clip', PLAN_STREETS = 'kova-plan-streets'
export const PLAN_NUMBERS = 'kova-plan-numbers', PLAN_BLOCKS = 'kova-plan-blocks', PLAN_WATERS = 'kova-plan-waters', PLAN_NATURE = 'kova-plan-nature'
/** Our stand-ins for the base map's names, lowest first: where two meet, the later one stays. */
export const PLAN_NAMES = [PLAN_NATURE, PLAN_WATERS, PLAN_NUMBERS, PLAN_BLOCKS, PLAN_STREETS] as const
/** A name goes by its middle, so one that starts beside the plan could still run over it. */
const MARGIN_M = 18
/** A shop that is only a pin stands on some floor of its own. */
const PIN_M = 20
const CELL_M = 12
/** What isn't the building: the street's own entrances, and tracks, which run on for blocks. */
const NOT_GROUND = new Set(['entrance', 'track'])

type XY = [number, number]
type Position = GeoJSON.Position

const ringsOf = (g: GeoJSON.Geometry): Position[][] =>
  g.type === 'Polygon' ? [g.coordinates[0]] : g.type === 'MultiPolygon' ? g.coordinates.map((p) => p[0]) : g.type === 'LineString' ? [g.coordinates] : []

/** The ground some shapes and pins cover, with a margin, as rectangles that don't overlap: whatever mess of
 *  rooms a plan is, a few dozen of them say it. */
export function groundOf(rings: Position[][], pins: Position[] = []): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  const first = rings.find((r) => r.length)?.[0] ?? pins[0]
  if (!first) return { type: 'FeatureCollection', features: [] }
  const [lon0, lat0] = first, ky = 111_320, kx = ky * Math.cos((lat0 * Math.PI) / 180)
  const xy = ([lon, lat]: Position): XY => [(lon - lon0) * kx, (lat - lat0) * ky]
  const rows = new Map<number, Set<number>>()
  const mark = (cx: number, cy: number) => { const row = rows.get(cy); if (row) row.add(cx); else rows.set(cy, new Set([cx])) }
  /** Every cell whose middle is within `r` of a point. */
  const disc = ([x, y]: XY, r: number) => {
    for (let j = Math.floor((y - r) / CELL_M); j <= Math.floor((y + r) / CELL_M); j++) for (let i = Math.floor((x - r) / CELL_M); i <= Math.floor((x + r) / CELL_M); i++) {
      if (Math.hypot((i + 0.5) * CELL_M - x, (j + 0.5) * CELL_M - y) <= r) mark(i, j)
    }
  }
  for (const pin of pins) disc(xy(pin), PIN_M)
  for (const ring of rings) {
    const line = ring.map(xy), closed = ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / CELL_M))
      for (let k = 0; k <= n; k++) disc([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], MARGIN_M)
    }
    if (!closed) continue
    const ys = line.map((p) => p[1])
    for (let j = Math.floor(Math.min(...ys) / CELL_M); j <= Math.floor(Math.max(...ys) / CELL_M); j++) {
      const y = (j + 0.5) * CELL_M, xs: number[] = []
      for (let i = 1; i < line.length; i++) { const [a, b] = [line[i - 1], line[i]]; if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) }
      xs.sort((p, q) => p - q)
      for (let k = 1; k < xs.length; k += 2) for (let i = Math.ceil(xs[k - 1] / CELL_M - 0.5); (i + 0.5) * CELL_M <= xs[k]; i++) mark(i, j)
    }
  }
  // Runs of cells, and runs alike in rows one above the other, are one rectangle.
  const boxes: { from: number; to: number; low: number; high: number }[] = []
  let open = new Map<string, (typeof boxes)[number]>()
  for (const j of [...rows.keys()].sort((a, b) => a - b)) {
    const cells = [...rows.get(j)!].sort((a, b) => a - b), next: typeof open = new Map()
    for (let i = 0; i < cells.length;) {
      let k = i
      while (cells[k + 1] === cells[k] + 1) k++
      const key = `${cells[i]},${cells[k]}`, above = open.get(key)
      const box = above?.high === j - 1 ? above : { from: cells[i], to: cells[k], low: j, high: j }
      if (box === above) box.high = j
      else boxes.push(box)
      next.set(key, box)
      i = k + 1
    }
    open = next
  }
  const at = (i: number, j: number): Position => [lon0 + (i * CELL_M) / kx, lat0 + (j * CELL_M) / ky]
  return {
    type: 'FeatureCollection',
    features: boxes.map(({ from, to, low, high }) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[at(from, low), at(to + 1, low), at(to + 1, high + 1), at(from, high + 1), at(from, low)]] } })),
  }
}

/** The ground of one floor of a station's or mall's plan. */
export function groundOfPlan(features: GeoJSON.Feature[]): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  const own = features.filter((f) => !NOT_GROUND.has(String(f.properties?.kind)))
  return groundOf(own.flatMap((f) => ringsOf(f.geometry)), own.flatMap((f) => (f.geometry.type === 'Point' ? [f.geometry.coordinates] : [])))
}

const NONE: GeoJSON.FeatureCollection<GeoJSON.Polygon> = { type: 'FeatureCollection', features: [] }
const NAMED = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'street', 'street_limited', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'service', 'track', 'major_rail', 'pedestrian']
const BIG = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']

const NAME = ['coalesce', ['get', 'name_en'], ['get', 'name']]
/** A border is drawn one way per country; the map asks for the United States', as Standard does. */
const OURS = ['match', ['get', 'worldview'], ['all', 'US'], true, false]
const WATERS = ['canal', 'river', 'stream', 'bay', 'ocean', 'reservoir', 'sea', 'water']
/** What each stand-in is, as Standard writes it at a plan's zooms (its layers building-number-label,
 *  block-number-label, waterway-label and water-line-label, natural- and water-point-label). */
const LAYERS: Record<(typeof PLAN_NAMES)[number], { 'source-layer': string; minzoom: number; filter: unknown; layout: Record<string, unknown>; halo: number }> = {
  [PLAN_STREETS]: {
    'source-layer': 'road', minzoom: PLAN_FADE.start - 0.2, halo: 1,
    filter: ['all', ['has', 'name'], ['match', ['get', 'class'], NAMED, true, false], ['!=', ['get', 'structure'], 'tunnel']],
    layout: {
      'symbol-placement': 'line', 'text-field': NAME, 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Bold'], 'text-transform': 'uppercase', 'text-letter-spacing': 0.15,
      'text-size': ['interpolate', ['linear'], ['zoom'], 10, ['match', ['get', 'class'], BIG, 9, 8], 18, ['match', ['get', 'class'], BIG, 16, 14]], 'text-max-angle': 30, 'text-padding': 1, 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'viewport',
    },
  },
  [PLAN_NUMBERS]: {
    'source-layer': 'housenum_label', minzoom: 17, halo: 1,
    // A tilted map has room for the near ones only.
    filter: ['case', ['<=', ['pitch'], 40], true, ['step', ['pitch'], true, 40, ['<', ['distance-from-center'], 0.4], 50, ['<', ['distance-from-center'], 0.2], 55, ['<', ['distance-from-center'], 0], 60, ['<=', ['distance-from-center'], -0.4]]],
    layout: { 'text-field': ['get', 'house_num'], 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 18, 11, 20, 13], 'text-padding': 20 },
  },
  [PLAN_BLOCKS]: {
    'source-layer': 'place_label', minzoom: 16, halo: 1.5,
    filter: ['all', ['==', ['get', 'class'], 'settlement_subdivision'], ['==', ['get', 'type'], 'block']],
    layout: { 'text-field': ['get', 'name'], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-max-width': 7, 'text-size': ['interpolate', ['linear'], ['zoom'], 18, 12, 20, 13] },
  },
  [PLAN_WATERS]: {
    'source-layer': 'natural_label', minzoom: PLAN_FADE.start - 0.2, halo: 0.5,
    filter: ['all', ['==', ['geometry-type'], 'LineString'], OURS, ['match', ['get', 'class'], WATERS, true, false]],
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 400, 'text-field': NAME, 'text-font': ['DIN Pro Italic', 'Arial Unicode MS Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 12, 18, 18], 'text-max-angle': 30, 'text-pitch-alignment': 'viewport' },
  },
  [PLAN_NATURE]: {
    'source-layer': 'natural_label', minzoom: PLAN_FADE.start - 0.2, halo: 0.5,
    filter: ['all', ['==', ['geometry-type'], 'Point'], OURS, ['any', ['match', ['get', 'class'], WATERS, true, false], ['all', ['match', ['get', 'class'], ['dock', 'glacier', 'landform', 'water_feature', 'wetland'], true, false], ['<=', ['get', 'filterrank'], 2]]]],
    layout: { 'text-field': NAME, 'text-font': ['DIN Pro Italic', 'Arial Unicode MS Regular'], 'text-size': 13, 'text-max-width': 7 },
  },
}
function inkOf(id: (typeof PLAN_NAMES)[number], dark: boolean, satellite: boolean): [ink: string, halo: string] {
  if (satellite) return ['#ffffff', 'rgba(0, 0, 0, 0.65)']
  const halo = dark ? '#2b2f38' : '#f2f2f2'
  if (id === PLAN_STREETS) return [dark ? '#d5dcea' : '#404040', halo]
  if (id === PLAN_WATERS || id === PLAN_NATURE) return [dark ? '#8fb4cc' : '#4a7d99', halo]
  return [dark ? '#9a9a9a' : '#808080', halo]
}

const clipped = new WeakSet<MapboxMap>()
/** Mapbox places names before it reads the clip, in the same frame. On a map that is still, no frame follows,
 *  so when more of the plan loads (or a tile of the clip does) a name on its new ground would stay there until
 *  the map next moved. One more frame lets the names go. */
function placeNamesAgain(map: MapboxMap) {
  if (clipped.has(map)) return
  clipped.add(map)
  let waiting = false
  map.on('sourcedata', (e) => {
    if (e.sourceId !== PLAN_CLIP || waiting) return
    waiting = true
    map.once('render', () => { waiting = false; map.triggerRepaint() })
  })
}

/** The streets' names and house numbers around a plan and none on its ground, or, with null, nothing: the base map's own are
 *  back then (`setPlanOver`). `over` is the plan's first layer: the names lie under it, so one that starts
 *  beside a building doesn't run into it either. Run again after a style has loaded. */
export function syncPlanStreets(map: MapboxMap, ground: GeoJSON.FeatureCollection<GeoJSON.Polygon> | null, { over, dark, satellite }: { over?: string; dark: boolean; satellite: boolean }) {
  if (!isStandard(map)) return
  const source = map.getSource(PLAN_CLIP) as GeoJSONSource | undefined
  if (!ground) {
    for (const id of [PLAN_CLIP, ...PLAN_NAMES]) if (map.getLayer(id)) map.removeLayer(id)
    source?.setData(NONE)
    return
  }
  placeNamesAgain(map)
  if (source) source.setData(ground)
  else map.addSource(PLAN_CLIP, { type: 'geojson', data: ground })
  const streets = streetsSource(map), before = over && map.getLayer(over) ? over : undefined
  for (const id of PLAN_NAMES) {
    const [ink, halo] = inkOf(id, dark, satellite)
    if (map.getLayer(id)) {
      map.setPaintProperty(id, 'text-color', ink)
      map.setPaintProperty(id, 'text-halo-color', halo)
    } else if (streets) {
      const { halo: width, ...layer } = LAYERS[id]
      map.addLayer({ id, type: 'symbol', source: streets, slot: 'middle', ...layer, paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': width, 'text-emissive-strength': 1 } } as LayerSpecification, before)
    }
  }
  if (!map.getLayer(PLAN_CLIP)) map.addLayer({ id: PLAN_CLIP, type: 'clip', source: PLAN_CLIP, slot: 'middle', layout: { 'clip-layer-types': ['symbol'] } } as LayerSpecification, before)
  else if (before) for (const id of [...PLAN_NAMES, PLAN_CLIP]) if (map.getLayer(id)) map.moveLayer(id, before)
}
