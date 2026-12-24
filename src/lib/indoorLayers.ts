// How Mapbox's airport floor plans are drawn, as in the iPhone app (MapboxIndoorLayers.swift): the
// plan fades in as you zoom, floors crossfade, gates are yellow plates that win every collision,
// and places are badges that arrive by kind: the way through first, then food and shops, then
// restrooms, then the rest, then lifts and stairs. The night colours are sampled from Apple Maps' own
// JFK, LaGuardia and Newark (December 2026), as in the iPhone app.
import type { ExpressionSpecification, LayerSpecification, Map as MapboxMap } from 'mapbox-gl'
import { FLOOR_FADE_MS, PLAN_FADE, swapsFloor } from './airportFloors'
import { ALL_SHAPES, type FloorShapes } from './floorShapes'
import { DIRECTORY_COLOR, GATE_INK, INDOOR_SOURCE, INDOOR_TILESET, KIND_RULES, NOT_PLACES, PLACE_SHAPES, indoorName, isFacility, type IndoorFloor, type IndoorKind } from './mapboxIndoor'
import { isStandard, streetsSource } from './mapStyle'
import type { Place } from './types'

type Exp = ExpressionSpecification
type SetName = 'a' | 'b'

const APRON = 'kova-indoor-apron'
const BUILDINGS = 'kova-indoor-buildings'
const ROADS = 'kova-indoor-roads'
export const STRUCTURE = 'kova-indoor-structure'
const EDGE = 'kova-indoor-edge'
const plan = (set: SetName) => `kova-indoor-floorplan-${set}`
const walls = (set: SetName) => `kova-indoor-walls-${set}`
const GATES = 'kova-indoor-gates'

/** When each kind of place joins the map, its dot (`dots`) before its badge, least wanted first: Mapbox places the topmost layer's
 *  symbols first, so the last here wins a collision (gates, on top of all, always do). */
export const TIERS = [
  { id: 'connectors', minzoom: 17.5, dots: 17.5, named: false },
  { id: 'services', minzoom: 17.2, dots: 16.6, named: true },
  { id: 'shops', minzoom: 16.3, dots: 15.9, named: true },
  { id: 'restrooms', minzoom: 16.6, dots: 16.2, named: false },
  { id: 'wayfinding', minzoom: 15.9, dots: 15.9, named: true },
] as const
type Tier = (typeof TIERS)[number]['id']
const places = (t: Tier) => `kova-indoor-places-${t}`
const dots = (t: Tier) => `kova-indoor-dots-${t}`

/** Layers a tap opens a place from. */
export const INDOOR_TAP_LAYERS = [GATES, ...TIERS.flatMap((t) => [places(t.id), dots(t.id)])]
/** What lies around the terminals at night, on Mapbox Standard only, and how each fades. */
const GROUNDS = { [APRON]: 'fill-opacity', [BUILDINGS]: 'fill-opacity', [ROADS]: 'line-opacity' } as const
/** Bottom to top. */
export const AIRPORT_LAYERS = [APRON, BUILDINGS, ROADS, STRUCTURE, plan('a'), walls('a'), plan('b'), walls('b'), EDGE, ...TIERS.map((t) => dots(t.id)), ...TIERS.map((t) => places(t.id)), GATES]

/** Apple's venue colours. At night flat slate units are set into lighter concourses and told apart by
 *  thin pale lines; the restrooms' purple is a muted one, so the badge stands out and not the room.
 *  By day the halls are white, their walls a cool hairline. */
export const PALETTE = {
  dark: { apron: '#314e77', building: '#3a4456', road: '#545556', structure: '#5e6c88', outline: '#8f9eba', corridor: '#8a97b2', room: '#5e6c88', restroom: '#776e96', inaccessible: '#4b5465', vacant: '#57595d', security: '#a77b94', gap: '#8f9eba', halo: '#151a26' },
  light: { apron: null, structure: '#e9ebf1', outline: '#a4aab8', corridor: '#ffffff', room: '#e4e6ef', restroom: '#e6d8f5', inaccessible: '#d4d7e0', vacant: '#dcdfe7', security: '#f6dfe5', gap: '#c2c7d3', halo: '#ffffff' },
} as const
/** By day a unit takes a breath of its badge's colour, so a food court and a row of shops read as such before
 *  their names do. At night Apple's units are all one slate. */
export const UNIT_TINT = { food: '#fdecdd', shop: '#fcf5df', medical: '#e0f1ec' }
export const LABEL = {
  dark: { food: '#ffffff', shop: '#ffffff', security: '#ffffff', other: '#ffffff' },
  light: { food: '#b84a0c', shop: '#7d5a00', security: '#8e2f4c', other: '#404040' },
}
const EVERYWHERE = { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]] }

/** Mapbox Standard's own road widths. */
const roadWidth = (values: [string[], number][], rest: number): Exp => ['match', ['get', 'class'], ...values.flat(), rest] as unknown as Exp
const LINKS = ['motorway_link', 'trunk_link', 'street', 'street_limited'], SMALL_LINKS = ['primary_link', 'secondary_link', 'tertiary_link']
const ROAD_WIDTH: Exp = ['interpolate', ['exponential', 1.5], ['zoom'],
  12, roadWidth([[['motorway', 'trunk'], 3.2], [['primary'], 3], [['secondary', 'tertiary'], 2.2], [LINKS, 0.7], [SMALL_LINKS, 0.4]], 0),
  18, roadWidth([[['motorway', 'trunk'], 30], [['primary'], 28], [['secondary', 'tertiary'], 26], [LINKS, 20], [SMALL_LINKS, 18]], 10),
  22, roadWidth([[['motorway', 'trunk'], 300], [['primary'], 280], [['secondary', 'tertiary'], 260], [LINKS, 200], [SMALL_LINKS, 180]], 100)]
/** The same widths by zoom, each a little more. */
const widened = (width: Exp, by: number): Exp => (width as unknown[]).map((v, i) => (i > 3 && i % 2 === 0 ? ['+', v, by] : v)) as unknown as Exp
const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', ...LINKS, ...SMALL_LINKS, 'service']

// ---------- filters
/** On one of these floors; of one that only some of its buildings are on, just the shapes that stand in those. */
const onFloor = (ids: string[], { kept }: FloorShapes = ALL_SHAPES): Exp => {
  const whole: Exp = ['in', ['get', 'floor_id'], ['literal', ids.filter((id) => !kept[id])]], parts = ids.filter((id) => kept[id])
  return parts.length ? ['any', whole, ...parts.map((id): Exp => ['all', ['==', ['get', 'floor_id'], id], ['in', ['get', 'id'], ['literal', kept[id]]]])] : whole
}
const isOne = (key: string, values: string[]): Exp => ['match', ['get', key], values, true, false]
const isNot = (key: string, values: string[]): Exp => ['match', ['get', key], values, false, true]
const hasName: Exp = ['!=', ['coalesce', ['get', 'name'], ''], '']
const isExit: Exp = ['in', 'Exit', ['to-string', ['get', 'name']]]
/** The label's `IndoorKind`, by the same rules the directory uses. */
const kindOf = ['case', ...KIND_RULES.flatMap(([kind, tests]) => [
  ['any', ...tests.flatMap((t) => ('named' in t ? t.named.map((n) => ['in', n, ['to-string', ['get', 'name']]]) : [isOne(t.key, [...t.is])]))], kind,
]), 'service'] as unknown as Exp
/** One value per kind; `service` is for the rest. */
const perKind = (values: Partial<Record<IndoorKind, unknown>>, rest: unknown) => ['match', kindOf, ...Object.entries(values).flat(), rest] as unknown as Exp

const TIER_KINDS: Record<Tier, IndoorKind[]> = {
  wayfinding: ['security', 'checkin', 'baggage', 'rail', 'bus', 'taxi'],
  shops: ['food', 'shop', 'lounge'],
  restrooms: ['restroom'],
  connectors: ['elevator', 'stairs'],
  services: ['info', 'money', 'lodging', 'medical', 'pets', 'parking', 'service'],
}

/** One tier's places on the chosen floors, by the same test as the directory (isDirectoryPlace).
 *  Every place is in exactly one tier; one drawn as a badge alone needs no name. */
export function tierFilter(tier: Tier, ids: string[], shapes?: FloorShapes): Exp {
  const named = TIERS.find((t) => t.id === tier)!.named
  return ['all', onFloor(ids, shapes), isOne('shape_type', PLACE_SHAPES), isNot('class', NOT_PLACES), isNot('type', ['inaccessible']),
    ['!', ['all', isOne('class', ['security']), isExit]],
    ...(named ? [hasName] : []), ['match', kindOf, TIER_KINDS[tier], true, false]] as unknown as Exp
}
const gateFilter = (ids: string[], shapes?: FloorShapes): Exp => ['all', onFloor(ids, shapes), ['==', ['get', 'shape_type'], 'gate'], hasName]
const wallFilter = (ids: string[], shapes: FloorShapes = ALL_SHAPES): Exp => ['all', onFloor(ids, shapes), ['!=', ['get', 'shape_type'], 'area'],
  // Its outline would cross the next building's floor.
  ...(shapes.spanning.length ? [['!', ['in', ['get', 'id'], ['literal', shapes.spanning]]] as Exp] : [])]

/** A room's fill, by what it is. The class alone doesn't say: restrooms are "venue_services", and
 *  lounges and an airline's own rooms are "travel", as a baggage carousel is. */
const roomColor = (p: (typeof PALETTE)['dark' | 'light']): Exp => ['case',
  isOne('type', ['restrooms']), p.restroom,
  // The way out past a checkpoint is a walkway.
  ['all', isOne('class', ['security']), ['!', isExit]], p.security,
  isOne('class', ['inaccessible', 'parking']), p.inaccessible,
  isOne('class', ['vacant']), p.vacant,
  isOne('class', ['corridor', 'post_security', 'pre_security', 'navigation', 'baggage_claim_area', 'security']), p.corridor,
  ...(p === PALETTE.light ? [['==', kindOf, 'food'], UNIT_TINT.food, ['==', kindOf, 'shop'], UNIT_TINT.shop] : []),
  p.room] as unknown as Exp
/** Concourses, the checkpoints standing in them (which would be hidden under them), the rooms along
 *  them, then baggage carousels. */
const ROOM_ORDER: Exp = ['case', isOne('class', ['security']), 0.75, isOne('shape_type', ['area']), 0, isOne('class', ['corridor']), 0.5, isOne('shape_type', ['carousel']), 2, 1]
/** A hall that runs on into a building on another floor lies under that floor. */
const roomOrder = ({ spanning }: FloorShapes): Exp => (spanning.length ? ['case', ['in', ['get', 'id'], ['literal', spanning]], -1, ROOM_ORDER] : ROOM_ORDER)

// ---------- badges
/** Material Symbols shapes (Apache 2.0) on a 24-unit square. */
const GLYPH = {
  food: 'M11 9H9V2H7v7H5V2H3v7c0 2.12 1.66 3.84 3.75 3.97V22h2.5v-9.03C11.34 12.84 13 11.12 13 9V2h-2v7zm5-3v8h2.5v8H21V2c-2.76 0-5 2.24-5 4z',
  shop: 'M19 6h-2c0-2.76-2.24-5-5-5S7 3.24 7 6H5c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-7-3c1.66 0 3 1.34 3 3H9c0-1.66 1.34-3 3-3zm0 10c-2.76 0-5-2.24-5-5h2c0 1.66 1.34 3 3 3s3-1.34 3-3h2c0 2.76-2.24 5-5 5z',
  security: 'M23 5.5V20c0 2.2-1.8 4-4 4h-7.3c-1.08 0-2.1-.43-2.85-1.19L1 14.83s1.26-1.23 1.3-1.25c.22-.19.49-.29.79-.29.22 0 .42.06.6.16.04.01 4.31 2.46 4.31 2.46V4c0-.83.67-1.5 1.5-1.5S11 3.17 11 4v7h1V1.5c0-.83.67-1.5 1.5-1.5S15 .67 15 1.5V11h1V2.5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5V11h1V5.5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5z',
  checkin: 'M22 10V6c0-1.11-.9-2-2-2H4c-1.1 0-2 .89-2 2v4c1.1 0 2 .9 2 2s-.89 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2s.9-2 2-2zm-9 7.5h-2v-2h2v2zm0-4.5h-2v-2h2v2zm0-4.5h-2v-2h2v2z',
  baggage: 'M17 6h-2V3c0-.55-.45-1-1-1h-4c-.55 0-1 .45-1 1v3H7c-1.1 0-2 .9-2 2v11c0 1.1.9 2 2 2 0 .55.45 1 1 1s1-.45 1-1h6c0 .55.45 1 1 1s1-.45 1-1c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zM9.5 18H8V9h1.5v9zm3.25 0h-1.5V9h1.5v9zm.75-12h-3V3.5h3V6zM16 18h-1.5V9H16v9z',
  rail: 'M12 2c-4.42 0-8 .5-8 4v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h12v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm3.5-6H6V6h5v5zm5.5 6c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm1.5-6h-5V6h5v5z',
  restroom: 'M5.5 22v-7.5H4V9c0-1.1.9-2 2-2h3c1.1 0 2 .9 2 2v5.5H9.5V22h-4zM18 22v-6h3l-2.54-7.63C18.18 7.55 17.42 7 16.56 7h-.12c-.86 0-1.63.55-1.9 1.37L12 16h3v6h3zM7.5 6c1.11 0 2-.89 2-2s-.89-2-2-2-2 .89-2 2 .89 2 2 2zm9 0c1.11 0 2-.89 2-2s-.89-2-2-2-2 .89-2 2 .89 2 2 2z',
  lounge: 'M21 5V3H3v2l8 9v5H6v2h12v-2h-5v-5l8-9zM7.43 7L5.66 5h12.69l-1.78 2H7.43z',
  elevator: 'M16 17.01V10h-2v7.01h-3L15 21l4-3.99h-3zM9 3L5 6.99h3V14h2V6.99h3L9 3z',
  stairs: 'M3 20h5v-4h4v-4h4V8h5V5h-8v4H9v4H5v4H3v3z',
  bus: 'M4 16c0 .88.39 1.67 1 2.22V20c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h8v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1.78c.61-.55 1-1.34 1-2.22V6c0-3.5-3.58-4-8-4s-8 .5-8 4v10zm3.5 1c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm9 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm1.5-6H6V6h12v5z',
  taxi: 'M18.92 6.01C18.72 5.42 18.16 5 17.5 5H15V3H9v2H6.5c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z',
  info: 'M10.5 9.5h3V20h-3zM12 3.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  money: 'M11.8 10.9c-2.27-.59-3-1.2-3-2.15 0-1.09 1.01-1.85 2.7-1.85 1.78 0 2.44.85 2.5 2.1h2.21c-.07-1.72-1.12-3.3-3.21-3.81V3h-3v2.16c-1.94.42-3.5 1.68-3.5 3.61 0 2.31 1.91 3.46 4.7 4.13 2.5.6 3 1.48 3 2.41 0 .69-.49 1.79-2.7 1.79-2.06 0-2.87-.92-2.98-2.1h-2.2c.12 2.19 1.76 3.42 3.68 3.83V21h3v-2.15c1.95-.37 3.5-1.5 3.5-3.55 0-2.84-2.43-3.81-4.7-4.4z',
  parking: 'M13 3H6v18h4v-6h3c3.31 0 6-2.69 6-6s-2.69-6-6-6zm.2 8H10V7h3.2c1.1 0 2 .9 2 2s-.9 2-2 2z',
  lodging: 'M7 13c1.66 0 3-1.34 3-3S8.66 7 7 7s-3 1.34-3 3 1.34 3 3 3zm12-6h-8v7H3V5H1v15h2v-3h18v3h2v-9c0-2.21-1.79-4-4-4z',
  medical: 'M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z',
  pets: 'M4.5 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM15 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM19.5 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM17.34 14.86c-.87-1.02-1.6-1.89-2.48-2.91-.46-.54-1.05-1.08-1.75-1.32-.36-.13-.74-.13-1.11-.13s-.75 0-1.11.12c-.7.25-1.28.78-1.75 1.32-.87 1.02-1.6 1.89-2.48 2.91-1.31 1.31-2.92 2.76-2.62 4.79.29 1.02 1.02 2.03 2.33 2.32.73.15 3.06-.44 5.54-.44h.18c2.48 0 4.81.58 5.54.44 1.31-.29 2.04-1.31 2.33-2.32.31-2.04-1.3-3.49-2.62-4.78z',
  service: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
} satisfies Record<IndoorKind, string>
/** Glyphs of their own within a kind, by the tiles' `type` or, for restrooms (one type for all), name. */
export const VARIANTS: { id: string; kind: IndoorKind; key: 'type' | 'name'; is: string[]; glyph: string }[] = [
  { id: 'mens', kind: 'restroom', key: 'name', is: ["Men's Restroom", 'Men’s Restroom'], glyph: 'M14 7h-4c-1.1 0-2 .9-2 2v6h2v7h4v-7h2V9c0-1.1-.9-2-2-2zM12 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z' },
  { id: 'womens', kind: 'restroom', key: 'name', is: ["Women's Restroom", 'Women’s Restroom'], glyph: 'M13.94 8.31C13.62 7.52 12.85 7 12 7s-1.62.52-1.94 1.31L7 16h3v6h4v-6h3l-3.06-7.69zM12 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z' },
  { id: 'bar', kind: 'food', key: 'type', is: ['bar', 'beer_and_spirits', 'breweries', 'irish_pub', 'wine'], glyph: GLYPH.lounge },
  { id: 'coffee', kind: 'food', key: 'type', is: ['coffee', 'cafe,_coffee,_tea'], glyph: 'M20 3H4v10c0 2.21 1.79 4 4 4h6c2.21 0 4-1.79 4-4v-3h2c1.11 0 2-.9 2-2V5c0-1.11-.89-2-2-2zm0 5h-2V5h2v3zM2 21h18v-2H2v2z' },
  { id: 'books', kind: 'shop', key: 'type', is: ['cards_gifts_and_books', 'news_dealers_and_newsstands', 'books', 'bookstores'], glyph: 'M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z' },
]
export const BADGE_COLOR: Record<IndoorKind, string> = {
  food: DIRECTORY_COLOR.food, shop: DIRECTORY_COLOR.shops, lounge: DIRECTORY_COLOR.lounges, security: DIRECTORY_COLOR.security, checkin: DIRECTORY_COLOR.checkin, baggage: DIRECTORY_COLOR.baggage,
  rail: DIRECTORY_COLOR.transit, bus: DIRECTORY_COLOR.transit, taxi: DIRECTORY_COLOR.ground, restroom: DIRECTORY_COLOR.restrooms, info: DIRECTORY_COLOR.info, parking: DIRECTORY_COLOR.parking,
  money: DIRECTORY_COLOR.info, elevator: DIRECTORY_COLOR.other, stairs: DIRECTORY_COLOR.other, lodging: DIRECTORY_COLOR.services, medical: DIRECTORY_COLOR.services, pets: DIRECTORY_COLOR.services, service: DIRECTORY_COLOR.services,
}
export const badgeId = (b: string) => `kova-badge-${b}`
export const GATE_PLATE = 'kova-gate-plate'
/** A station's tracks and platforms, as its signs have them: white on slate. */
export const TRACK_PLATE = 'kova-track-plate'
const TRACK_PLATE_COLOR = '#42537a'
const KINDS = Object.keys(GLYPH) as IndoorKind[]
const badge = ['case', ...VARIANTS.flatMap((v) => [['all', isOne(v.key, v.is), ['==', kindOf, v.kind]], badgeId(v.id)]), perKind(Object.fromEntries(KINDS.filter((k) => k !== 'service').map((k) => [k, badgeId(k)])), badgeId('service'))] as unknown as Exp
const kindColor: Exp = perKind(Object.fromEntries(KINDS.filter((k) => BADGE_COLOR[k] !== BADGE_COLOR.service).map((k) => [k, BADGE_COLOR[k]])), BADGE_COLOR.service)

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

export function addImages(map: MapboxMap) {
  images ??= [...KINDS.map((k) => ({ id: k as string, kind: k, glyph: GLYPH[k] })), ...VARIANTS].flatMap(({ id, kind, glyph }) => {
    const data = draw(24, 24, (c) => {
      c.beginPath()
      c.arc(12, 12, 11, 0, 2 * Math.PI)
      c.fillStyle = BADGE_COLOR[kind]
      c.fill()
      // A thin edge parts the badge from a room of its own colour.
      c.lineWidth = 1
      c.strokeStyle = 'rgba(21, 26, 38, 0.35)'
      c.stroke()
      c.translate(5, 5)
      c.scale(14 / 24, 14 / 24)
      c.fillStyle = '#ffffff'
      c.fill(new Path2D(glyph), 'evenodd')
    })
    return data ? [{ id: badgeId(id), data }] : []
  })
  for (const { id, data } of images) if (!map.hasImage(id)) map.addImage(id, data, { pixelRatio: RATIO })
  if (!map.hasImage(TRACK_PLATE)) {
    const plate = draw(18, 16, (c) => {
      c.beginPath()
      c.roundRect(0.75, 0.75, 16.5, 14.5, 4)
      c.fillStyle = TRACK_PLATE_COLOR
      c.fill()
      c.lineWidth = 1
      c.strokeStyle = 'rgba(255, 255, 255, 0.9)'
      c.stroke()
    })
    if (plate) map.addImage(TRACK_PLATE, plate, { pixelRatio: RATIO, stretchX: [[6 * RATIO, 12 * RATIO]], stretchY: [[6 * RATIO, 10 * RATIO]], content: [3 * RATIO, 2 * RATIO, 15 * RATIO, 14 * RATIO] })
  }
  if (map.hasImage(GATE_PLATE)) return
  const plate = draw(20, 18, (c) => {
    c.beginPath()
    c.roundRect(0.5, 0.5, 19, 17, 4.5)
    c.fillStyle = DIRECTORY_COLOR.gates
    c.fill()
  })
  // Only the middle stretches, so the corners stay round however long the gate's name is.
  if (plate) map.addImage(GATE_PLATE, plate, { pixelRatio: RATIO, stretchX: [[6 * RATIO, 14 * RATIO]], stretchY: [[6 * RATIO, 12 * RATIO]], content: [4 * RATIO, 2 * RATIO, 16 * RATIO, 16 * RATIO] })
}

// ---------- layers
const planOpacity = (shown: boolean): Exp => ['interpolate', ['linear'], ['zoom'], PLAN_FADE.start, 0, PLAN_FADE.end, shown ? 1 : 0]
/** In over a quarter of a zoom level, not at once. */
const fadeIn = (zoom: number): Exp => ['interpolate', ['linear'], ['zoom'], zoom, 0, zoom + 0.25, 1]
export const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

const shownKey = (ids: string[], shapes: FloorShapes) => (shapes === ALL_SHAPES ? ids.join() : JSON.stringify([ids, shapes]))

/** The airport's layers on one map: two sets of plan layers take turns, so the floor left fades out
 *  while the new one fades in. */
export class AirportLayers {
  private front: SetName = 'a'
  /** Floors each set holds. */
  private held: Record<SetName, string[]> = { a: [], b: [] }
  private shown = ''
  private shapes = ALL_SHAPES
  private cancelFlip: (() => void) | null = null
  private on = true
  private apron = false
  private dark = false

  constructor(private map: MapboxMap) {}

  /** Puts the layers (back) on a style that has just loaded, or redraws them for day or night. */
  install(dark: boolean, floorIds: string[], on: boolean, shapes = ALL_SHAPES) {
    const { map } = this
    this.cancelFlip?.()
    this.on = on
    this.front = 'a'
    this.held = { a: floorIds, b: [] }
    this.shown = shownKey(floorIds, shapes)
    this.shapes = shapes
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
    // Apple's navy ground around the terminals, over the map's land and under its roads.
    if (standard) {
      if (!map.getSource(APRON)) map.addSource(APRON, { type: 'geojson', data: EVERYWHERE as GeoJSON.Polygon })
      map.addLayer({
        id: APRON, type: 'fill', source: APRON, slot: 'bottom', minzoom: PLAN_FADE.start, layout: { visibility },
        paint: { 'fill-color': PALETTE.dark.apron, 'fill-antialias': false, 'fill-emissive-strength': 1, 'fill-opacity': planOpacity(this.apron && dark), 'fill-opacity-transition': { duration: reducedMotion() ? 0 : 350, delay: 0 } },
      } as LayerSpecification)
      // Standard outlines its roads and shades its flat buildings near black at night, with no
      // setting for either: ours lie over them, a soft slate and Apple's grey.
      const streets = streetsSource(map)
      const grounds = planOpacity(this.apron && dark), transition = { duration: reducedMotion() ? 0 : 350, delay: 0 }
      if (streets) {
        addPlan({
          id: BUILDINGS, type: 'fill', source: streets, 'source-layer': 'building', minzoom: PLAN_FADE.start, filter: ['all', ['!=', ['get', 'type'], 'building:part'], ['!=', ['to-string', ['get', 'underground']], 'true']],
          paint: { 'fill-color': PALETTE.dark.building, 'fill-emissive-strength': 1, 'fill-opacity': grounds, 'fill-opacity-transition': transition },
        })
        addPlan({
          id: ROADS, type: 'line', source: streets, 'source-layer': 'road', minzoom: PLAN_FADE.start,
          filter: ['all', ['==', ['geometry-type'], 'LineString'], isOne('class', ROAD_CLASSES), isNot('structure', ['tunnel'])],
          layout: { visibility, 'line-cap': 'round', 'line-join': 'round' },
          // Past the outline's width, and blurred: an edge rather than a line.
          paint: { 'line-color': PALETTE.dark.road, 'line-width': widened(ROAD_WIDTH, 5), 'line-blur': 1.5, 'line-emissive-strength': 1, 'line-opacity': grounds, 'line-opacity-transition': transition },
        })
      }
    }
    this.dark = dark
    const addTop = (layer: object) => map.addLayer({ source: INDOOR_SOURCE, 'source-layer': 'indoor_label', ...layer, ...(standard ? { slot: 'top' } : {}) } as LayerSpecification)

    // The terminal itself, under every floor.
    addPlan({ id: STRUCTURE, type: 'fill', 'source-layer': 'indoor_structure', paint: { 'fill-color': p.structure, 'fill-outline-color': p.outline, 'fill-emissive-strength': 1 } })
    for (const set of ['a', 'b'] as const) {
      const transition = { duration: reducedMotion() ? 0 : FLOOR_FADE_MS, delay: 0 }
      addPlan({
        id: plan(set), type: 'fill', 'source-layer': 'indoor_floorplan', minzoom: PLAN_FADE.start, filter: onFloor(this.held[set], shapes),
        layout: { visibility, 'fill-sort-key': roomOrder(shapes) },
        paint: {
          'fill-color': roomColor(p),
          'fill-opacity': planOpacity(set === this.front), 'fill-opacity-transition': transition, 'fill-emissive-strength': 1,
        },
      })
      addPlan({
        id: walls(set), type: 'line', 'source-layer': 'indoor_floorplan', minzoom: PLAN_FADE.start, filter: wallFilter(this.held[set], shapes),
        paint: {
          'line-color': p.gap, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.5, 17, 1, 19, 1.5],
          'line-opacity': planOpacity(set === this.front), 'line-opacity-transition': transition, 'line-emissive-strength': 1,
        },
      })
    }
    // The terminal's own edge, over the rooms along it.
    addPlan({ id: EDGE, type: 'line', 'source-layer': 'indoor_structure', minzoom: PLAN_FADE.start, paint: { 'line-color': p.outline, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 1, 17, 2, 19, 3], 'line-opacity': planOpacity(true), 'line-emissive-strength': 1 } })
    // A small dot for a place whose badge has no room yet; a placed badge covers its dot.
    for (const t of TIERS) {
      addTop({
        id: dots(t.id), type: 'circle', minzoom: t.dots, filter: tierFilter(t.id, floorIds, shapes), layout: { visibility },
        paint: {
          'circle-color': kindColor,
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 15.6, 2, 18, 3.5], 'circle-opacity': fadeIn(t.dots),
          'circle-stroke-color': dark ? 'rgba(26, 26, 26, 0.6)' : '#ffffff', 'circle-stroke-width': 0.8, 'circle-stroke-opacity': fadeIn(t.dots), 'circle-emissive-strength': 1,
        },
      })
    }
    for (const t of TIERS) {
      addTop({
        id: places(t.id), type: 'symbol', minzoom: t.minzoom, filter: tierFilter(t.id, floorIds, shapes),
        layout: {
          visibility, 'icon-image': badge, 'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.8, 17, 0.95, 19, 1.1], 'icon-padding': 1,
          // The checkpoint and baggage claim before the desks and carousels in them.
          'symbol-sort-key': perKind({ security: 0, rail: 0, checkin: 2 }, 1),
          ...(t.named ? {
            'text-field': ['case', ['==', ['get', 'name'], 'Security'], 'Security Checkpoint', ['get', 'name']], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 16, 12, 17, 13, 19, 15],
            // Beside the badge on whichever side has room; a name that doesn't fit leaves its badge.
            'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 1.05, 'text-max-width': 7, 'text-justify': 'auto', 'text-padding': 1, 'text-optional': true,
          } : {}),
        },
        paint: {
          'icon-opacity': fadeIn(t.minzoom), 'icon-emissive-strength': 1,
          ...(t.named ? {
            'text-color': perKind({ food: label.food, shop: label.shop, security: label.security }, label.other),
            'text-opacity': fadeIn(t.minzoom), 'text-halo-color': p.halo, 'text-halo-width': 1.25, 'text-emissive-strength': 1,
          } : {}),
        },
      })
    }
    addTop({
      id: GATES, type: 'symbol', minzoom: PLAN_FADE.start, filter: gateFilter(floorIds, shapes),
      layout: {
        visibility, 'icon-image': GATE_PLATE, 'icon-text-fit': 'both', 'icon-text-fit-padding': [1, 2, 1, 2], 'icon-padding': 1, 'text-padding': 1,
        // Neighbouring gates step aside for each other rather than one hiding the next.
        'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'], 'text-radial-offset': 0.35, 'text-justify': 'center',
        'text-field': ['get', 'name'], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 15, 10, 16, 12, 17, 14, 19, 16],
      },
      paint: { 'icon-opacity': fadeIn(PLAN_FADE.start), 'text-opacity': fadeIn(PLAN_FADE.start), 'text-color': GATE_INK, 'icon-emissive-strength': 1, 'text-emissive-strength': 1 },
    })
  }

  setVisible(on: boolean) {
    if (on === this.on) return
    this.on = on
    for (const id of AIRPORT_LAYERS) if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
  }

  /** Navy ground, slate buildings and grey roads around the terminals while their plan is on
   *  screen, at night only. */
  setApron(on: boolean) {
    this.apron = on
    for (const [id, opacity] of Object.entries(GROUNDS)) if (this.map.getLayer(id)) this.map.setPaintProperty(id, opacity, planOpacity(on && this.dark))
  }

  /** Draws these floors. A building's floor swapped for another crossfades; terminals coming and
   *  going with their tiles join or leave the set showing, so the whole airport doesn't blink. `shapes`
   *  keeps a floor two terminals share to the one that is on it. */
  show(floorIds: string[], floors: IndoorFloor[], shapes = ALL_SHAPES) {
    const key = shownKey(floorIds, shapes)
    if (key === this.shown || !this.map.getLayer(GATES)) return
    this.shown = key
    this.shapes = shapes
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
    this.map.setFilter(plan(set), onFloor(ids, this.shapes))
    this.map.setFilter(walls(set), wallFilter(ids, this.shapes))
    const order = roomOrder(this.shapes)
    if (JSON.stringify(this.map.getLayoutProperty(plan(set), 'fill-sort-key')) !== JSON.stringify(order)) this.map.setLayoutProperty(plan(set), 'fill-sort-key', order)
  }

  private fade() {
    for (const set of ['a', 'b'] as const) {
      this.map.setPaintProperty(plan(set), 'fill-opacity', planOpacity(set === this.front))
      this.map.setPaintProperty(walls(set), 'line-opacity', planOpacity(set === this.front))
    }
  }

  private setLabels(ids: string[]) {
    for (const t of TIERS) { this.map.setFilter(dots(t.id), tierFilter(t.id, ids, this.shapes)); this.map.setFilter(places(t.id), tierFilter(t.id, ids, this.shapes)) }
    this.map.setFilter(GATES, gateFilter(ids, this.shapes))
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
      return { title, subtitle: describers.get(map)?.(f.properties ?? {}, { latitude, longitude }) ?? '', latitude, longitude, indoor: true, facility: isFacility(f.properties ?? {}) }
    }
  } catch { /* style mid-reload */ }
  return null
}
