// Airport floor plans from Mapbox's indoor tileset (mapbox.indoor-v3): rooms, corridors, shops
// and gates for the airports Mapbox maps inside (JFK, LGA, EWR, ATL, LAX, ORD, DFW, MIA, TPA,
// MCO, LHR and more). Mirrors Waypoint/Models/MapboxIndoor.swift in the iPhone app so both pick
// the same building, the same default floors and the same connected floors.

export const INDOOR_SOURCE = 'kova-indoor'
export const INDOOR_TILESET = 'mapbox://mapbox.indoor-v3'
/** Indoor tiles only exist from zoom 14; below that there is nothing to read. */
export const INDOOR_TILE_MIN_ZOOM = 14

export interface IndoorFloor {
  id: string
  /** What the floor button shows: "1", "4". */
  name: string
  /** What the terminal's signs call it, where that differs (airportSigns). */
  label?: string
  /** "Check-In Level", "Gates Level". */
  description: string
  structureIds: string[]
  zIndex: number
  isDefault: boolean
  connectedFloorIds: string[]
  /** Floors this one replaces: the other levels of the same building. */
  conflictedFloorIds: string[]
  /** The buildings that open on this floor, where that isn't all of them (`openingAtGates`). */
  opens?: string[]
}

export interface IndoorStructure {
  id: string
  name: string
  latitude: number
  longitude: number
}

type Props = Record<string, unknown> | null | undefined

const list = (v: unknown) => (typeof v === 'string' ? v.split(';').filter(Boolean) : [])

export function parseFloor(p: Props): IndoorFloor | null {
  if (!p || typeof p.id !== 'string') return null
  return {
    id: p.id,
    name: typeof p.name === 'string' ? p.name : '',
    description: typeof p.description === 'string' ? p.description : '',
    structureIds: list(p.structure_ids),
    zIndex: Number.isFinite(Number(p.z_index)) ? Number(p.z_index) : 0,
    isDefault: p.is_default === true || p.is_default === 1 || p.is_default === 'true',
    connectedFloorIds: list(p.connected_floor_ids),
    conflictedFloorIds: list(p.conflicted_floor_ids),
  }
}

export function parseStructure(p: Props, names: Map<string, string> = new Map()): IndoorStructure | null {
  if (!p || typeof p.id !== 'string') return null
  const latitude = Number(p.center_lat), longitude = Number(p.center_lon)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || p.center_lat == null || p.center_lon == null) return null
  return { id: p.id, name: typeof p.name === 'string' && p.name ? p.name : names.get(p.id) ?? '', latitude, longitude }
}

/** A floor picked, with the neighbours' floors it connects to, as they were known then. */
export type FloorPick = string[]
export const pickOf = (f: IndoorFloor): FloorPick => [f.id, ...f.connectedFloorIds]

/** A floor some of its buildings are on (`on`) while the others show another of their levels (`off`). */
export interface PartFloor { id: string; on: string[]; off: string[] }

/**
 * Floors to draw, and which of them each building is on: the floor last picked for it, by hand there or
 * by way of a terminal it connects to, else the one it opens on. `picks` is newest first. The building under the
 * camera makes no difference, so panning to the next terminal never changes a floor on screen. A floor two
 * buildings share stays for the one that nothing else covers, and is in `parts`: it is drawn only there.
 */
export function floorsShown(floors: IndoorFloor[], picks: FloorPick[]): { visible: string[]; byStructure: Map<string, string>; parts: PartFloor[] } {
  const byId = new Map(floors.map((f) => [f.id, f]))
  const shown = new Set<string>(), replaced = new Set<string>(), byStructure = new Map<string, string>()
  const covered = (id: string) => byStructure.has(id)
  const claim = (f: IndoorFloor, ids: string[]) => { for (const id of ids) if (!covered(id)) byStructure.set(id, f.id) }
  const show = (f: IndoorFloor) => {
    shown.add(f.id)
    claim(f, f.structureIds)
    f.conflictedFloorIds.forEach((id) => replaced.add(id))
  }
  /** `own`: the buildings a floor is for before any other of the group, however many share it. */
  const add = (ids: (IndoorFloor | undefined)[], own: (f: IndoorFloor) => string[]) => {
    const group = ids.filter((f): f is IndoorFloor => !!f)
    const partly = group.filter((f) => f.structureIds.some(covered))
    // Where neither is a building's own, the one fewer buildings share, then the lower.
    const whole = group.filter((f) => !replaced.has(f.id) && !partly.includes(f)).sort((a, b) => a.structureIds.length - b.structureIds.length || a.zIndex - b.zIndex)
    for (const f of [...whole, ...partly]) claim(f, own(f))
    whole.forEach(show)
    // Replaced in one of its buildings is not replaced in the others.
    for (const f of group) if (!shown.has(f.id) && f.structureIds.some(covered) && f.structureIds.some((id) => (byStructure.get(id) ?? f.id) === f.id)) show(f)
  }
  for (const pick of picks) add(pick.map((id) => byId.get(id)), (f) => (f.id === pick[0] ? f.structureIds : []))
  add(floors.filter((f) => f.isDefault), (f) => f.opens ?? [])
  // Two parts of one level can both show in a building; two levels of it can't.
  const parts = [...shown].sort().flatMap((id): PartFloor[] => {
    const f = byId.get(id)!
    const off = f.structureIds.filter((s) => {
      const g = byId.get(byStructure.get(s)!)!
      return g !== f && (g.zIndex !== f.zIndex || g.conflictedFloorIds.includes(id) || f.conflictedFloorIds.includes(g.id))
    })
    return off.length ? [{ id, on: f.structureIds.filter((s) => !off.includes(s)), off }] : []
  })
  const nowhere = new Set(parts.filter((p) => !p.on.length).map((p) => p.id))
  return { visible: [...shown].filter((id) => !nowhere.has(id)).sort(), byStructure, parts: parts.filter((p) => p.on.length) }
}
export const visibleFloorIds = (floors: IndoorFloor[], picks: FloorPick[]): string[] => floorsShown(floors, picks).visible

/**
 * The floors with each terminal opening on its gates, as Apple Maps opens it, rather than on Mapbox's
 * default: baggage claim or the street door, at JFK, LaGuardia and Newark. Settled building by building
 * (`opens`): a floor it shares with a second terminal can be the one for it and not for the other. A
 * building whose own default has the gates, or with no floor described so, is left as it is, and so is a
 * default it shares with a building that has no gates floor of its own. Mirrors `openingAtGates` in the iPhone app.
 */
export function openingAtGates(floors: IndoorFloor[]): IndoorFloor[] {
  // Not JFK Terminal 5's "Arrival Gates Level".
  const hasGates = (f: IndoorFloor) => /gates/i.test(f.description) && !/arrival/i.test(f.description)
  // "Baggage Claim & Gates Level" is the last choice: all LaGuardia Terminal B has, but JFK Terminal 4 has better.
  const rank = (f: IndoorFloor) => (/baggage/i.test(f.description) ? 1 : 0)
  const settled = (f: IndoorFloor) => f.isDefault && !rank(f)
  /** Which gates floor each building opens on, and the buildings Mapbox opens on another floor. */
  const opensOn = new Map<string, string>(), moved = new Set<string>()
  // A default with the gates, then the plainest: "Gates Level" before "Check-In & Gates Level". Of two alike the
  // upper: Terminal 4's third floor has most of its gates, its second a few.
  const order = floors.filter(hasGates).sort((a, b) => Number(settled(b)) - Number(settled(a)) || rank(a) - rank(b) || a.description.length - b.description.length || b.zIndex - a.zIndex || (a.id < b.id ? -1 : 1))
  for (const f of order) for (const id of f.structureIds) {
    if (opensOn.has(id)) continue
    opensOn.set(id, f.id)
    if (!settled(f)) moved.add(id)
  }
  if (!opensOn.size) return floors
  const left = (f: IndoorFloor) => !f.structureIds.length || f.structureIds.some((id) => !moved.has(id))
  return floors.map((f) => {
    const gates = f.structureIds.some((id) => opensOn.get(id) === f.id), isDefault = gates || (f.isDefault && left(f))
    if (!isDefault) return f.isDefault ? { ...f, isDefault } : f
    return { ...f, isDefault, opens: f.structureIds.filter((id) => (opensOn.get(id) ?? f.id) === f.id) }
  })
}

export function metresBetween(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.latitude - a.latitude) * rad, dLon = (b.longitude - a.longitude) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h))
}

/**
 * The building the camera is looking at: the nearest centre within reach. Parking garages only
 * count when nothing else is close; people open a terminal, not its car park.
 */
export function structureNear(center: { latitude: number; longitude: number }, structures: IndoorStructure[], within = 700): IndoorStructure | null {
  const near = structures.filter((s) => metresBetween(center, s) <= within)
  const buildings = near.filter((s) => !/parking/i.test(s.name))
  const pool = buildings.length ? buildings : near
  return pool.reduce<IndoorStructure | null>((best, s) => (!best || metresBetween(center, s) < metresBetween(center, best) ? s : best), null)
}

/** The building's floors, lowest first. */
export function floorsOf(structure: IndoorStructure, floors: IndoorFloor[]): IndoorFloor[] {
  return floors.filter((f) => f.structureIds.includes(structure.id)).sort((a, b) => a.zIndex - b.zIndex)
}

/** Dedupes tile-boundary copies of the same metadata row. */
export function uniqueById<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>()
  return rows.filter((r) => !seen.has(r.id) && seen.add(r.id))
}

export type DirectoryCategory =
  | 'gates' | 'food' | 'shops' | 'lounges' | 'attractions' | 'checkin' | 'security' | 'baggage' | 'restrooms' | 'info'
  | 'transit' | 'ground' | 'parking' | 'travel' | 'services' | 'other'

export const DIRECTORY_TITLES: Record<DirectoryCategory, string> = {
  gates: 'Gates', food: 'Food & Drink', shops: 'Shops', lounges: 'Lounges', attractions: 'Rides & Attractions', checkin: 'Check-in', security: 'Security',
  baggage: 'Baggage Claim', restrooms: 'Restrooms', info: 'Information', transit: 'Trains & Transit', ground: 'Taxis, Pick-up & Rental Cars',
  parking: 'Parking', travel: 'Travel', services: 'Services', other: 'Other',
}
/** What people look for first, then getting in and out, as on iPhone. */
export const DIRECTORY_ORDER: DirectoryCategory[] = ['gates', 'food', 'shops', 'lounges', 'attractions', 'checkin', 'security', 'baggage', 'restrooms', 'info', 'transit', 'ground', 'parking', 'travel', 'services', 'other']
export const DIRECTORY_COLOR: Record<DirectoryCategory, string> = {
  // Gates, food, shops, lounges, checkpoints, restrooms and information as sampled from Apple Maps.
  gates: '#cfa416', food: '#e06f17', shops: '#dda51c', lounges: '#e06f17', attractions: '#e0457b', checkin: '#4d80c7', security: '#8e2f4c', baggage: '#8c7359',
  restrooms: '#8f63c6', info: '#80858f', transit: '#3373f2', ground: '#1a9e99', parking: '#3d7adb', travel: '#3373f2', services: '#3a918f', other: '#80858f',
}
/** Gate codes, on the mustard of `DIRECTORY_COLOR.gates`. */
export const GATE_INK = '#3b310d'
export const DIRECTORY_ICON: Record<DirectoryCategory, string> = {
  gates: 'flight_takeoff', food: 'restaurant', shops: 'local_mall', lounges: 'local_bar', attractions: 'attractions', checkin: 'confirmation_number', security: 'pan_tool',
  baggage: 'luggage', restrooms: 'wc', info: 'info', transit: 'directions_transit', ground: 'local_taxi', parking: 'local_parking', travel: 'luggage', services: 'category', other: 'location_on',
}

// ---------- what a label is
type Test = { key: 'class' | 'type' | 'shape_type'; is: string[] } | { named: string[] }
/** What a place is, read from the tiles' `class`, `type` and name; the first rule that fits wins. The
 *  class alone doesn't say: check-in desks, lounges, baggage offices and hotels are all "travel". The
 *  badge, the zoom it appears at, its directory group and whether Google is asked all come from this,
 *  so they can't disagree. Checked against every JFK, LaGuardia and Newark label (December 23, 2026);
 *  mirrors MapboxIndoorLayers.Kind in the iPhone app. */
export const KIND_RULES = [
  ['restroom', [{ key: 'type', is: ['restrooms'] }]],
  ['elevator', [{ key: 'type', is: ['elevator'] }]],
  ['stairs', [{ key: 'class', is: ['connector'] }]],
  ['food', [{ key: 'class', is: ['restaurants'] }]],
  ['shop', [{ key: 'class', is: ['retail'] }]],
  ['security', [{ key: 'class', is: ['security'] }, { key: 'type', is: ['security_checkpoint'] }]],
  // "ticketing)" is a slip in the tiles.
  ['checkin', [{ key: 'class', is: ['ticketing', 'check-in', 'self_check-in'] }, { key: 'type', is: ['ticketing', 'ticketing)'] }]],
  // An airline's lounge may have no type of its own; its name says it.
  ['lounge', [{ key: 'type', is: ['airport_lounges'] }, { named: ['Lounge', 'Sky Club', 'Admirals Club', 'United Club', 'Centurion', 'Clubhouse', 'Polaris'] }]],
  ['baggage', [{ key: 'shape_type', is: ['carousel'] }, { key: 'class', is: ['baggage_claim_area', 'baggage_services'] }, { key: 'type', is: ['baggage_claim', 'baggage_carousels'] }, { named: ['Baggage', 'Bag Claim'] }]],
  ['rail', [{ key: 'class', is: ['train_station'] }, { key: 'type', is: ['rail_services', 'transports'] }]],
  ['bus', [{ key: 'class', is: ['shuttle'] }, { key: 'type', is: ['shuttle_bus'] }]],
  ['taxi', [{ key: 'class', is: ['transportation'] }]],
  ['parking', [{ key: 'class', is: ['parking'] }]],
  ['lodging', [{ key: 'type', is: ['lodging'] }]],
  ['info', [{ key: 'class', is: ['information', 'customer_services', 'travel'] }, { key: 'type', is: ['customer_service_desks'] }, { named: ['Information'] }]],
  ['money', [{ key: 'type', is: ['atm', 'money_exchanges', 'banking_and_financial', 'credit_unions'] }]],
  ['medical', [{ key: 'class', is: ['healthcare'] }]],
  ['pets', [{ key: 'class', is: ['animal_relief_area'] }, { key: 'type', is: ['pet_area'] }]],
] as const satisfies readonly (readonly [string, readonly Test[]])[]
export type IndoorKind = (typeof KIND_RULES)[number][0] | 'service'

export function indoorKind(p: Record<string, unknown>): IndoorKind {
  const name = String(p.name ?? '')
  for (const [kind, tests] of KIND_RULES) {
    if ((tests as readonly Test[]).some((t) => ('named' in t ? t.named.some((n) => name.includes(n)) : t.is.includes(String(p[t.key] ?? ''))))) return kind
  }
  return 'service'
}

const KIND_CATEGORY: Record<IndoorKind, DirectoryCategory> = {
  food: 'food', shop: 'shops', lounge: 'lounges', security: 'security', checkin: 'checkin', baggage: 'baggage', rail: 'transit', bus: 'transit', taxi: 'ground',
  restroom: 'restrooms', info: 'info', parking: 'parking', elevator: 'services', stairs: 'services', money: 'services', lodging: 'services', medical: 'services', pets: 'services', service: 'services',
}
/** Groups a label the way the iPhone directory does. */
export const directoryCategory = (p: Record<string, unknown>): DirectoryCategory => (p.shape_type === 'gate' ? 'gates' : KIND_CATEGORY[indoorKind(p)])

/** Whether a label is part of the building, not a business someone would look up: everything but
 *  shops, eateries, lounges, hotels and services with a counter. */
export function isFacility(p: Record<string, unknown>): boolean {
  if (p.shape_type === 'gate' || p.type === 'atm') return true
  if (['food', 'shop', 'lounge', 'lodging'].includes(indoorKind(p))) return false
  return p.type === 'restrooms' || !['services', 'experiences', 'uncategorized'].includes(String(p.class))
}

/** Shapes that can be a place. An "area" is a checkpoint, a baggage claim hall or a play area. */
export const PLACE_SHAPES = ['poi', 'occupant', 'room', 'carousel', 'area']
/** Classes that never are: floor space, blank rooms and the signs between them. */
export const NOT_PLACES = ['corridor', 'vacant', 'inaccessible', 'pre_security', 'post_security', 'navigation']

/** Labels that are real places: not the floor and building captions, corridors or blank rooms, nor
 *  a way out through security, which isn't a checkpoint. */
export function isDirectoryPlace(p: Record<string, unknown>): boolean {
  const name = typeof p.name === 'string' ? p.name.trim() : ''
  if (!name) return false
  if (p.shape_type === 'gate') return true
  if (!PLACE_SHAPES.includes(String(p.shape_type)) || NOT_PLACES.includes(String(p.class)) || p.type === 'inaccessible') return false
  if (p.class === 'security' && name.includes('Exit')) return false
  // Lifts and stairs are on the map; a garage's floors are all called "Parking".
  return p.class !== 'connector' && !['elevator', 'stairs', 'escalator'].includes(String(p.type)) && name !== 'Parking'
}

/** The tiles call a checkpoint only "Security". */
export const placeLabel = (p: Record<string, unknown>): string => {
  const name = String(p.name ?? '').trim()
  return name === 'Security' && indoorKind(p) === 'security' ? 'Security Checkpoint' : name
}

/** A label's name, else what its badge shows: an unnamed restroom or lift opens too. */
export function indoorName(p: Record<string, unknown> | null | undefined): string | null {
  // The tiles spell this one as a single word.
  if (p?.type === 'wheelchairlift') return 'Wheelchair Lift'
  const name = p ? placeLabel(p) : ''
  if (name) return p?.shape_type === 'gate' && !/^gate /i.test(name) ? `Gate ${name}` : name
  switch (p?.type) {
    case 'restrooms': return 'Restroom'
    case 'elevator': return 'Elevator'
    case 'escalator': return 'Escalator'
    case 'stairs': return 'Stairs'
    default: return null
  }
}
