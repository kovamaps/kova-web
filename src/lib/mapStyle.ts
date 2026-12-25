import type { Map as GLMap, LayerSpecification } from 'mapbox-gl'

// The iPhone app draws Mapbox Standard (see CarPlayMapStyle in the iOS repo): 3D buildings,
// landmarks and trees, gold motorways, day or night light. The web uses the same style so both
// apps look like one product.
export const STANDARD = 'mapbox://styles/mapbox/standard'
export const STANDARD_SATELLITE = 'mapbox://styles/mapbox/standard-satellite'

export function standardConfig(dark: boolean, satellite = false): Record<string, unknown> {
  const shared = { lightPreset: dark ? 'night' : 'day', showPointOfInterestLabels: true, showTransitLabels: true, showPlaceLabels: true, showRoadLabels: true }
  if (satellite) return shared
  return {
    ...shared,
    theme: 'default',
    show3dObjects: true,
    colorMotorways: '#f5c24a',
    colorTrunks: '#fadb8c',
  }
}

/** Maps with a floor plan showing, and whether it's the night one. */
const planOver = new WeakMap<GLMap, { night: boolean }>()

/** Maps whose Transit layer names the stations itself, with their lines. */
const ownStations = new WeakSet<GLMap>()

/** Around a night plan the roads are Apple's neutral grey with pale names, not gold, and the walkways
 *  that run through jet bridges and terminals aren't drawn. */
export const PLAN_ROADS: Record<string, unknown> = { colorRoads: '#545556', colorMotorways: '#545556', colorTrunks: '#545556', colorRoadLabels: '#d5dcea', roadsBrightness: 1, showPedestrianRoads: false }
/** What a floor plan replaces on the base map: buildings that would stand over it, names (every floor's
 *  at once, and the terminal's own) that would double the plan's, and street names, house numbers and the
 *  names of water (these go by `showPlaceLabels`), which would cross it. Standard has one switch for the
 *  whole map and none for a place on it, so planStreets.ts writes the last three again around the plan. */
const HIDDEN = ['show3dObjects', 'showPointOfInterestLabels', 'showTransitLabels', 'showRoadLabels', 'showPlaceLabels']

/** The Standard style's settings for this map. While a floor plan shows, its 3D objects lie flat (they
 *  would stand over it) and its place names go: they are every floor's at once, over the plan's own. */
export function configFor(map: GLMap, dark: boolean, satellite = false): Record<string, unknown> {
  const config = standardConfig(dark, satellite)
  const plan = planOver.get(map)
  if (ownStations.has(map)) config.showTransitLabels = false
  if (!plan) return config
  return { ...config, showPointOfInterestLabels: false, showTransitLabels: false, showRoadLabels: false, showPlaceLabels: false, ...(satellite ? {} : { show3dObjects: false, ...(plan.night && dark ? PLAN_ROADS : {}) }) }
}

function setBasemap(map: GLMap, key: string, value: unknown) {
  try { if (value !== undefined && isStandard(map) && map.getConfigProperty('basemap', key) != null) map.setConfigProperty('basemap', key, value) } catch { /* style loading; style.load applies it */ }
}

/** The base map's own stations go while the Transit layer draws them with their lines. Remembered for
 *  the next style load. */
export function setOwnStations(map: GLMap, on: boolean) {
  if (on === ownStations.has(map)) return
  if (on) ownStations.add(map)
  else ownStations.delete(map)
  setBasemap(map, 'showTransitLabels', !on && !planOver.has(map))
}

/** Clears the base map for a floor plan, or puts it back. Remembered for the next style load. */
export function setPlanOver(map: GLMap, on: boolean, night = false) {
  const was = planOver.get(map)
  if (on ? was?.night === night : !was) return
  if (on) planOver.set(map, { night })
  else planOver.delete(map)
  const set = (key: string, value: unknown) => setBasemap(map, key, value)
  if (on !== !!was) for (const key of HIDDEN) set(key, !on && !(key === 'showTransitLabels' && ownStations.has(map)))
  if ((on && night) !== !!was?.night) for (const key of Object.keys(PLAN_ROADS)) set(key, on && night ? PLAN_ROADS[key] : roadDefault(map, key))
}

/** A road setting as Kova has it without a plan: ours, else the style's own. */
function roadDefault(map: GLMap, key: string): unknown {
  const own = standardConfig(false)[key]
  if (own !== undefined) return own
  try { return map.getSchema('basemap')?.[key]?.default } catch { return undefined }
}

/** True when the loaded style imports Mapbox Standard (its layers live inside the import). */
export function isStandard(map: GLMap): boolean {
  try { return (map.getStyle()?.imports?.length ?? 0) > 0 } catch { return false }
}

const STREETS = 'kova-streets'
/**
 * The Mapbox Streets v8 tiles, for our own place and venue labels. Classic styles expose them as
 * the poi-label layer's source; Standard keeps its sources inside the import, so add our own.
 */
export function streetsSource(map: GLMap): string | null {
  const base = map.getLayer('poi-label')
  if (base && 'source' in base) return base.source as string
  if (!isStandard(map)) return null
  if (!map.getSource(STREETS)) map.addSource(STREETS, { type: 'vector', url: 'mapbox://mapbox.mapbox-streets-v8' })
  return STREETS
}

/** Keep the streets tiles loading even when no visible layer uses them (venue place lists read them). */
export function ensureStreetsProbe(map: GLMap): string | null {
  const source = streetsSource(map)
  if (!source || source !== STREETS) return source
  if (!map.getLayer('kova-streets-probe')) {
    map.addLayer({ id: 'kova-streets-probe', type: 'circle', source, 'source-layer': 'poi_label', minzoom: 14, paint: { 'circle-radius': 0, 'circle-opacity': 0 }, slot: 'bottom' } as LayerSpecification)
  }
  return source
}

const CLASSIC_LABELS = ['road-label-simple', 'road-label', 'road-number-shield', 'poi-label']

/**
 * Add a layer above roads but below the map's names: Standard's "middle" slot, or before the
 * first classic label layer. `above` puts it over another of our layers on classic styles.
 */
export function addBelowLabels(map: GLMap, layer: LayerSpecification, above?: string, slot: 'bottom' | 'middle' | 'top' = 'middle') {
  if (isStandard(map)) return map.addLayer({ ...layer, slot } as LayerSpecification)
  const before = above && map.getLayer(above) ? above : CLASSIC_LABELS.find((id) => map.getLayer(id))
  map.addLayer(layer, before)
}

/** Basemap places (shops, stations, landmarks) under a point, on either kind of style. */
export function placesAt(map: GLMap, box: [[number, number], [number, number]]) {
  if (isStandard(map)) {
    try {
      return map.queryRenderedFeatures(box, { target: { featuresetId: 'poi', importId: 'basemap' } } as never)
    } catch { return [] }
  }
  const layers = (map.getStyle().layers ?? []).filter((l) => l.type === 'symbol' && /poi|transit|airport/.test(l.id)).map((l) => l.id)
  return layers.length ? map.queryRenderedFeatures(box, { layers }) : []
}

const MODE_KEY = 'kova.map3d.v1'
export function prefers3D(): boolean { try { return localStorage.getItem(MODE_KEY) === '1' } catch { return false } }
export function setPrefers3D(on: boolean) { try { localStorage.setItem(MODE_KEY, on ? '1' : '0') } catch { /* optional */ } }
