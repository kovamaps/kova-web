// How Mapbox's airport floor plans are drawn, as in the iPhone app (MapboxIndoorLayers.swift): the
// plan fades in as you zoom, floors crossfade, gates are yellow plates that win every collision,
// and places are badges that arrive by kind: the way through first, then food and shops, then
// restrooms, then the rest, then lifts and stairs.
import type { ExpressionSpecification, LayerSpecification, Map as MapboxMap } from 'mapbox-gl'
import { FLOOR_FADE_MS, PLAN_FADE, swapsFloor } from './airportFloors'
import { DIRECTORY_COLOR, INDOOR_SOURCE, INDOOR_TILESET, indoorName, type IndoorFloor } from './mapboxIndoor'
import { isStandard } from './mapStyle'
import type { Place } from './types'

type Exp = ExpressionSpecification
type SetName = 'a' | 'b'

const STRUCTURE = 'kova-indoor-structure'
const plan = (set: SetName) => `kova-indoor-floorplan-${set}`
const walls = (set: SetName) => `kova-indoor-walls-${set}`
const GATES = 'kova-indoor-gates'

/** When each kind of place joins the map, least wanted first: Mapbox places the topmost layer's
 *  symbols first, so the last here wins a collision (gates, on top of all, always do). */
export const TIERS = [
  { id: 'connectors', minzoom: 17.5, named: false },
  { id: 'services', minzoom: 17.2, named: true },
  { id: 'shops', minzoom: 16.3, named: true },
  { id: 'restrooms', minzoom: 16.8, named: false },
  { id: 'wayfinding', minzoom: 15.9, named: true },
] as const
type Tier = (typeof TIERS)[number]['id']
const places = (t: Tier) => `kova-indoor-places-${t}`
const dots = (t: Tier) => `kova-indoor-dots-${t}`

/** Layers a tap opens a place from. */
export const INDOOR_TAP_LAYERS = [GATES, ...TIERS.flatMap((t) => [places(t.id), dots(t.id)])]
export const AIRPORT_LAYERS = [STRUCTURE, plan('a'), walls('a'), plan('b'), walls('b'), ...TIERS.map((t) => dots(t.id)), ...TIERS.map((t) => places(t.id)), GATES]

/** Apple's venue colours: slate at night, pale grey by day. */
const PALETTE = {
  dark: { structure: '#576382', corridor: '#808cab', room: '#616e8c', inaccessible: '#454f69', security: '#736b8c', wall: '#9eabc7', halo: '#262e40' },
  light: { structure: '#ededf2', corridor: '#fefefe', room: '#e3e3eb', inaccessible: '#d4d4db', security: '#f2e3e6', wall: '#b3b3b3', halo: '#ffffff' },
}
const LABEL = {
  dark: { restaurants: '#ffad73', retail: '#ffd666', security: '#ff8c94', other: '#f2f2f2' },
  light: { restaurants: '#c75414', retail: '#946b00', security: '#bf2633', other: '#404040' },
}

// ---------- filters
const onFloor = (ids: string[]): Exp => ['in', ['get', 'floor_id'], ['literal', ids]]
const isOne = (key: string, values: string[]): Exp => ['match', ['get', key], values, true, false]
const isNot = (key: string, values: string[]): Exp => ['match', ['get', key], values, false, true]
const hasName: Exp = ['!=', ['coalesce', ['get', 'name'], ''], '']
const isCarousel: Exp = ['==', ['get', 'shape_type'], 'carousel']
const isRestroom: Exp = ['all', isOne('class', ['venue_services']), ['==', ['get', 'type'], 'restrooms']]
const WAY = ['security', 'ticketing', 'travel', 'transportation']
const SHOP = ['restaurants', 'retail']

const KIND: Record<Tier, Exp> = {
  wayfinding: ['any', isCarousel, isOne('class', WAY)],
  shops: ['all', ['!', isCarousel], isOne('class', SHOP)],
  restrooms: ['all', ['!', isCarousel], isRestroom],
  connectors: ['all', ['!', isCarousel], isOne('class', ['connector'])],
  services: ['all', ['!', isCarousel], isNot('class', [...WAY, ...SHOP, 'connector']), ['!', isRestroom]],
}

/** One tier's places on the chosen floors: not the floor and building captions, corridors or blank
 *  rooms. Every place is in exactly one tier; one drawn as a badge alone needs no name. */
export function tierFilter(tier: Tier, ids: string[]): Exp {
  const named = TIERS.find((t) => t.id === tier)!.named
  return ['all', onFloor(ids), isOne('shape_type', ['poi', 'occupant', 'room', 'carousel']),
    isNot('class', ['corridor', 'vacant', 'inaccessible', 'pre_security', 'post_security']), isNot('type', ['inaccessible']),
    ...(named ? [hasName] : []), KIND[tier]] as Exp
}
const gateFilter = (ids: string[]): Exp => ['all', onFloor(ids), ['==', ['get', 'shape_type'], 'gate'], hasName]
const wallFilter = (ids: string[]): Exp => ['all', onFloor(ids), ['!=', ['get', 'shape_type'], 'area']]

// ---------- badges
/** Material Symbols shapes (Apache 2.0) on a 24-unit square. */
const GLYPH = {
  food: 'M11 9H9V2H7v7H5V2H3v7c0 2.12 1.66 3.84 3.75 3.97V22h2.5v-9.03C11.34 12.84 13 11.12 13 9V2h-2v7zm5-3v8h2.5v8H21V2c-2.76 0-5 2.24-5 4z',
  shop: 'M19 6h-2c0-2.76-2.24-5-5-5S7 3.24 7 6H5c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-7-3c1.66 0 3 1.34 3 3H9c0-1.66 1.34-3 3-3zm0 10c-2.76 0-5-2.24-5-5h2c0 1.66 1.34 3 3 3s3-1.34 3-3h2c0 2.76-2.24 5-5 5z',
  security: 'M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-2 16l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z',
  checkin: 'M22 10V6c0-1.11-.9-2-2-2H4c-1.1 0-2 .89-2 2v4c1.1 0 2 .9 2 2s-.89 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2s.9-2 2-2zm-9 7.5h-2v-2h2v2zm0-4.5h-2v-2h2v2zm0-4.5h-2v-2h2v2z',
  baggage: 'M17 6h-2V3c0-.55-.45-1-1-1h-4c-.55 0-1 .45-1 1v3H7c-1.1 0-2 .9-2 2v11c0 1.1.9 2 2 2 0 .55.45 1 1 1s1-.45 1-1h6c0 .55.45 1 1 1s1-.45 1-1c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zM9.5 18H8V9h1.5v9zm3.25 0h-1.5V9h1.5v9zm.75-12h-3V3.5h3V6zM16 18h-1.5V9H16v9z',
  transit: 'M12 2c-4.42 0-8 .5-8 4v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h12v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm3.5-6H6V6h5v5zm5.5 6c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm1.5-6h-5V6h5v5z',
  restroom: 'M5.5 22v-7.5H4V9c0-1.1.9-2 2-2h3c1.1 0 2 .9 2 2v5.5H9.5V22h-4zM18 22v-6h3l-2.54-7.63C18.18 7.55 17.42 7 16.56 7h-.12c-.86 0-1.63.55-1.9 1.37L12 16h3v6h3zM7.5 6c1.11 0 2-.89 2-2s-.89-2-2-2-2 .89-2 2 .89 2 2 2zm9 0c1.11 0 2-.89 2-2s-.89-2-2-2-2 .89-2 2 .89 2 2 2z',
  lounge: 'M21 10c-1.1 0-2 .9-2 2v3H5v-3c0-1.1-.9-2-2-2s-2 .9-2 2v5c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2v-5c0-1.1-.9-2-2-2zm-3-5H6c-1.1 0-2 .9-2 2v2.15c1.16.41 2 1.51 2 2.82V14h12v-2.03c0-1.3.84-2.4 2-2.82V7c0-1.1-.9-2-2-2z',
  elevator: 'M16 17.01V10h-2v7.01h-3L15 21l4-3.99h-3zM9 3L5 6.99h3V14h2V6.99h3L9 3z',
  stairs: 'M3 20h5v-4h4v-4h4V8h5V5h-8v4H9v4H5v4H3v3z',
  service: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
}
type Badge = keyof typeof GLYPH
const BADGE_COLOR: Record<Badge, string> = {
  food: DIRECTORY_COLOR.food, shop: DIRECTORY_COLOR.shops, security: DIRECTORY_COLOR.security, checkin: DIRECTORY_COLOR.checkin, baggage: DIRECTORY_COLOR.baggage,
  transit: DIRECTORY_COLOR.transit, restroom: DIRECTORY_COLOR.restrooms, lounge: DIRECTORY_COLOR.lounges, elevator: '#8c8c8c', stairs: '#8c8c8c', service: '#8c8c8c',
}
const badgeId = (b: Badge) => `kova-badge-${b}`
const GATE_PLATE = 'kova-gate-plate'

const badge: Exp = ['case',
  isCarousel, badgeId('baggage'),
  ['==', ['get', 'type'], 'restrooms'], badgeId('restroom'),
  ['==', ['get', 'type'], 'elevator'], badgeId('elevator'),
  ['match', ['get', 'class'],
    'restaurants', badgeId('food'), 'retail', badgeId('shop'), 'security', badgeId('security'), 'ticketing', badgeId('checkin'),
    ['travel', 'transportation'], badgeId('transit'), 'connector', badgeId('stairs'),
    // An airline's lounge has no class of its own; its name says it.
    ['case', ['in', 'Lounge', ['to-string', ['get', 'name']]], badgeId('lounge'), badgeId('service')]]]

const RATIO = 3
function draw(width: number, height: number, paint: (c: CanvasRenderingContext2D) => void): ImageData | null {
  const canvas = document.createElement('canvas')
  canvas.width = width * RATIO
  canvas.height = height * RATIO
  const c = canvas.getContext('2d')
  if (!c) return null
  c.scale(RATIO, RATIO)
  paint(c)
  return c.getImageData(0, 0, canvas.width, canvas.height)
}
// Drawn once a page; the map keeps its own copy per style.
let images: { id: string; data: ImageData }[] | null = null

function addImages(map: MapboxMap) {
  images ??= (Object.keys(GLYPH) as Badge[]).flatMap((b) => {
    const data = draw(24, 24, (c) => {
      c.beginPath()
      c.arc(12, 12, 11, 0, 2 * Math.PI)
      c.fillStyle = BADGE_COLOR[b]
      c.fill()
      c.lineWidth = 1.5
      c.strokeStyle = '#ffffff'
      c.stroke()
      c.translate(5, 5)
      c.scale(14 / 24, 14 / 24)
      c.fillStyle = '#ffffff'
      c.fill(new Path2D(GLYPH[b]), 'evenodd')
    })
    return data ? [{ id: badgeId(b), data }] : []
  })
  for (const { id, data } of images) if (!map.hasImage(id)) map.addImage(id, data, { pixelRatio: RATIO })
  if (map.hasImage(GATE_PLATE)) return
  const plate = draw(20, 16, (c) => {
    c.beginPath()
    c.roundRect(0.5, 0.5, 19, 15, 4)
    c.fillStyle = '#facc1a'
    c.fill()
    c.lineWidth = 1
    c.strokeStyle = 'rgba(0, 0, 0, 0.28)'
    c.stroke()
  })
  // Only the middle stretches, so the corners stay round however long the gate's name is.
  if (plate) map.addImage(GATE_PLATE, plate, { pixelRatio: RATIO, stretchX: [[6 * RATIO, 14 * RATIO]], stretchY: [[6 * RATIO, 10 * RATIO]], content: [5 * RATIO, 2 * RATIO, 15 * RATIO, 14 * RATIO] })
}

// ---------- layers
const planOpacity = (shown: boolean): Exp => ['interpolate', ['linear'], ['zoom'], PLAN_FADE.start, 0, PLAN_FADE.end, shown ? 1 : 0]
/** In over a quarter of a zoom level, not at once. */
const fadeIn = (zoom: number): Exp => ['interpolate', ['linear'], ['zoom'], zoom, 0, zoom + 0.25, 1]
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The airport's layers on one map: two sets of plan layers take turns, so the floor left fades out
 *  while the new one fades in. */
export class AirportLayers {
  private front: SetName = 'a'
  /** Floors each set holds. */
  private held: Record<SetName, string[]> = { a: [], b: [] }
  private shown: string[] = []
  private cancelFlip: (() => void) | null = null
  private on = true

  constructor(private map: MapboxMap) {}

  /** Puts the layers (back) on a style that has just loaded, or redraws them for day or night. */
  install(dark: boolean, floorIds: string[], on: boolean) {
    const { map } = this
    this.cancelFlip?.()
    this.on = on
    this.front = 'a'
    this.held = { a: floorIds, b: [] }
    this.shown = floorIds
    addImages(map)
    if (!map.getSource(INDOOR_SOURCE)) map.addSource(INDOOR_SOURCE, { type: 'vector', url: INDOOR_TILESET })
    for (const id of AIRPORT_LAYERS) if (map.getLayer(id)) map.removeLayer(id)

    const p = dark ? PALETTE.dark : PALETTE.light
    const label = dark ? LABEL.dark : LABEL.light
    const standard = isStandard(map)
    const visibility = on ? 'visible' : 'none'
    // Standard: plans above roads and under our route lines; names with the map's own labels.
    // Classic styles: the same order, by the first label layer.
    const below = ['road-label-simple', 'road-label', 'road-number-shield', 'poi-label'].find((id) => map.getLayer(id))
    const ground = standard ? (map.getLayer('alt-casing') ? 'alt-casing' : undefined) : map.getLayer('alt-line') ? 'alt-line' : below
    const addPlan = (layer: object) => map.addLayer({ source: INDOOR_SOURCE, layout: { visibility }, ...layer, ...(standard ? { slot: 'middle' } : {}) } as LayerSpecification, ground)
    const addTop = (layer: object) => map.addLayer({ source: INDOOR_SOURCE, 'source-layer': 'indoor_label', ...layer, ...(standard ? { slot: 'top' } : {}) } as LayerSpecification)

    // The terminal itself, under every floor.
    addPlan({ id: STRUCTURE, type: 'fill', 'source-layer': 'indoor_structure', paint: { 'fill-color': p.structure, 'fill-outline-color': p.wall, 'fill-emissive-strength': 1 } })
    for (const set of ['a', 'b'] as const) {
      const transition = { duration: reducedMotion() ? 0 : FLOOR_FADE_MS, delay: 0 }
      // Concourses, then the rooms along them, then baggage carousels on top.
      addPlan({
        id: plan(set), type: 'fill', 'source-layer': 'indoor_floorplan', minzoom: PLAN_FADE.start, filter: onFloor(this.held[set]),
        layout: { visibility, 'fill-sort-key': ['match', ['get', 'shape_type'], 'area', 0, 'carousel', 2, 1] },
        paint: {
          'fill-color': ['match', ['get', 'class'],
            ['corridor', 'post_security', 'pre_security', 'travel'], p.corridor,
            ['inaccessible', 'parking', 'vacant'], p.inaccessible,
            'security', p.security,
            p.room],
          'fill-opacity': planOpacity(set === this.front), 'fill-opacity-transition': transition, 'fill-emissive-strength': 1,
        },
      })
      addPlan({
        id: walls(set), type: 'line', 'source-layer': 'indoor_floorplan', minzoom: PLAN_FADE.start, filter: wallFilter(this.held[set]),
        paint: {
          'line-color': p.wall, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.4, 19, 1.2],
          'line-opacity': planOpacity(set === this.front), 'line-opacity-transition': transition, 'line-emissive-strength': 1,
        },
      })
    }
    // A small dot for a place whose badge has no room yet; a placed badge covers its dot.
    for (const t of TIERS) {
      addTop({
        id: dots(t.id), type: 'circle', minzoom: t.minzoom, filter: tierFilter(t.id, floorIds), layout: { visibility },
        paint: {
          'circle-color': ['match', ['get', 'class'], 'restaurants', DIRECTORY_COLOR.food, 'retail', DIRECTORY_COLOR.shops, 'security', DIRECTORY_COLOR.security,
            ['travel', 'transportation', 'ticketing'], DIRECTORY_COLOR.transit,
            'venue_services', ['match', ['get', 'type'], 'restrooms', DIRECTORY_COLOR.restrooms, '#8c8c8c'], '#8c8c8c'],
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 15.6, 2, 18, 3.5], 'circle-opacity': fadeIn(t.minzoom),
          'circle-stroke-color': dark ? 'rgba(26, 26, 26, 0.6)' : '#ffffff', 'circle-stroke-width': 0.8, 'circle-stroke-opacity': fadeIn(t.minzoom), 'circle-emissive-strength': 1,
        },
      })
    }
    for (const t of TIERS) {
      addTop({
        id: places(t.id), type: 'symbol', minzoom: t.minzoom, filter: tierFilter(t.id, floorIds),
        layout: {
          visibility, 'icon-image': badge, 'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.7, 18, 0.9, 20, 1], 'icon-padding': 1,
          ...(t.named ? {
            'text-field': ['get', 'name'], 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 16, 10.5, 19, 13],
            // Beside the badge on whichever side has room; a name that doesn't fit leaves its badge.
            'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 1.05, 'text-max-width': 7, 'text-justify': 'auto', 'text-padding': 1, 'text-optional': true,
          } : {}),
        },
        paint: {
          'icon-opacity': fadeIn(t.minzoom), 'icon-emissive-strength': 1,
          ...(t.named ? {
            'text-color': ['match', ['get', 'class'], 'restaurants', label.restaurants, 'retail', label.retail, 'security', label.security, label.other],
            'text-opacity': fadeIn(t.minzoom), 'text-halo-color': p.halo, 'text-halo-width': 1.4, 'text-emissive-strength': 1,
          } : {}),
        },
      })
    }
    // Black on airport yellow.
    addTop({
      id: GATES, type: 'symbol', minzoom: PLAN_FADE.start, filter: gateFilter(floorIds),
      layout: {
        visibility, 'icon-image': GATE_PLATE, 'icon-text-fit': 'both', 'icon-text-fit-padding': [1, 3, 1, 3],
        'text-field': ['get', 'name'], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 15, 11, 17, 12.5, 19, 14],
      },
      paint: { 'icon-opacity': fadeIn(PLAN_FADE.start), 'text-opacity': fadeIn(PLAN_FADE.start), 'text-color': '#000000', 'icon-emissive-strength': 1, 'text-emissive-strength': 1 },
    })
  }

  setVisible(on: boolean) {
    if (on === this.on) return
    this.on = on
    for (const id of AIRPORT_LAYERS) if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
  }

  /** Draws these floors. A building's floor swapped for another crossfades; terminals coming and
   *  going with their tiles join or leave the set showing, so the whole airport doesn't blink. */
  show(floorIds: string[], floors: IndoorFloor[]) {
    if (floorIds.join() === this.shown.join() || !this.map.getLayer(GATES)) return
    this.shown = floorIds
    this.cancelFlip?.()
    this.cancelFlip = null
    const onScreen = this.held[this.front]
    if (!swapsFloor(onScreen, floorIds, floors) || !this.on) {
      this.hold(this.front, floorIds)
      this.fade()
      this.setLabels(floorIds)
      return
    }
    const back: SetName = this.front === 'a' ? 'b' : 'a'
    this.hold(back, floorIds)
    // The new floor's shapes are cut in a worker. Fading at once would fade to an empty terminal,
    // so wait for them, though never long enough for the tap to feel ignored.
    this.cancelFlip = whenReady(this.map, () => {
      this.cancelFlip = null
      this.front = back
      this.fade()
      this.setLabels(floorIds)
    })
  }

  private hold(set: SetName, ids: string[]) {
    this.held[set] = ids
    this.map.setFilter(plan(set), onFloor(ids))
    this.map.setFilter(walls(set), wallFilter(ids))
  }

  private fade() {
    for (const set of ['a', 'b'] as const) {
      this.map.setPaintProperty(plan(set), 'fill-opacity', planOpacity(set === this.front))
      this.map.setPaintProperty(walls(set), 'line-opacity', planOpacity(set === this.front))
    }
  }

  private setLabels(ids: string[]) {
    for (const t of TIERS) { this.map.setFilter(dots(t.id), tierFilter(t.id, ids)); this.map.setFilter(places(t.id), tierFilter(t.id, ids)) }
    this.map.setFilter(GATES, gateFilter(ids))
  }

  dispose() { this.cancelFlip?.() }
}

const FLIP_WAIT_MS = 250

/** Runs `then` once the indoor tiles have been cut again, or after a quarter of a second. */
function whenReady(map: MapboxMap, then: () => void): () => void {
  let done = false
  const stop = () => { done = true; clearTimeout(timer); map.off('render', check) }
  const finish = () => { if (done) return; stop(); try { then() } catch { /* style reloading; install applies the floors */ } }
  let frames = 0
  const check = () => {
    // The first frame starts the work; only later ones can say it's finished.
    if (++frames > 1 && map.isSourceLoaded(INDOOR_SOURCE)) finish()
    else map.triggerRepaint()
  }
  const timer = setTimeout(finish, FLIP_WAIT_MS)
  map.on('render', check)
  map.triggerRepaint()
  return stop
}

// ---------- taps
type Describe = (p: Record<string, unknown>, at: { latitude: number; longitude: number }) => string
const describers = new WeakMap<MapboxMap, Describe>()
/** How a tapped place says where it is ("Terminal 4, Level 3"): the indoor layer knows the floors. */
export function describeIndoorPlaces(map: MapboxMap, describe: Describe | null) {
  if (describe) describers.set(map, describe)
  else describers.delete(map)
}

/** The indoor place under a point, as something the place card can open. Placed at the label, not
 *  the pointer: a name can run right across a concourse. */
export function indoorPlaceAt(map: MapboxMap, box: [[number, number], [number, number]]): Place | null {
  try {
    const layers = INDOOR_TAP_LAYERS.filter((id) => map.getLayer(id))
    if (!layers.length) return null
    for (const f of map.queryRenderedFeatures(box, { layers })) {
      const title = f.geometry.type === 'Point' ? indoorName(f.properties) : null
      if (!title || f.geometry.type !== 'Point') continue
      const [longitude, latitude] = f.geometry.coordinates as [number, number]
      return { title, subtitle: describers.get(map)?.(f.properties ?? {}, { latitude, longitude }) ?? '', latitude, longitude, indoor: true }
    }
  } catch { /* style mid-reload */ }
  return null
}
