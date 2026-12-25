// Turns OpenStreetMap elements for one airport into its directory file (public/indoor/<code>.json).
// Runs only in scripts/build-nyc-airports.ts, never in the browser: the app downloads the finished
// rows. The rules are the iPhone app's (Waypoint/Models/IndoorMap.swift and
// ViewModels/IndoorViewModel.swift, kova-maps-ios PR #130), so both apps list the same places.
import type { AirportData, AirportOutline, AirportPlace } from './airportDirectory'
import { metresToRing, nameKey, ownerOf, terminalDesignation } from './airportDirectory'
import { floorNames, floorRefs, inside, outlinesOf, parseLevels, runsOf } from './indoor'
import { metresBetween, type DirectoryCategory } from './mapboxIndoor'

interface Point { lat: number; lon: number }
type Tags = Record<string, string>
export interface OsmElement {
  type: 'node' | 'way' | 'relation'
  id: number
  tags?: Tags
  geometry?: (Point | null)[]
  lat?: number
  lon?: number
  members?: { role?: string; geometry?: (Point | null)[] }[]
}

/** The mark `nyc_airport_sync.py` puts on a place that stands in a terminal but has no mapped floor. */
export const WITHIN_TERMINAL = 'within:terminal'
/** How far past its radius an airport's stations, curbs and car parks are looked for (iOS `groundReach`). */
export const GROUND_REACH_M = 700
const SAME_PLACE_M = 15
const SAME_GATE_M = 150

const NOISE = new Set(['waste_basket', 'recycling', 'bench', 'clock', 'vending_machine', 'parking_entrance', 'waste_disposal',
  'bicycle_parking', 'smoking_area', 'dog_toilet', 'fire_extinguisher', 'letter_box', 'post_box', 'telephone', 'shelter', 'trolley_bay', 'luggage_trolley'])
const FOOD = new Set(['restaurant', 'cafe', 'fast_food', 'bar', 'pub', 'food_court', 'ice_cream', 'biergarten'])
const isPrivate = (t: Tags) => ['private', 'no', 'permit'].includes(t.access ?? '')

export function levelsOf(t: Tags): number[] {
  return [...new Set([...parseLevels(t.level), ...parseLevels(t.repeat_on)])].sort((a, b) => a - b)
}

type Landside = 'parking_garage' | 'parking' | 'car_rental' | 'taxi' | 'pickup' | 'rail_station' | 'bus_station'

/** What's around a terminal, outside it. */
export function landside(t: Tags): Landside | null {
  if (t.amenity === 'parking') return t.parking === 'multi-storey' ? 'parking_garage' : 'parking'
  if (t.amenity === 'car_rental' || t.amenity === 'taxi' || t.amenity === 'bus_station') return t.amenity
  if (t.aeroway === 'passenger_pickup') return 'pickup'
  if (t.highway === 'bus_stop') return 'bus_station'
  if (t.railway === 'station' || t.public_transport === 'station') return t.station === 'bus' ? 'bus_station' : 'rail_station'
  return null
}

/** Security, baggage claim and indoor pet relief, only where the tags say so. */
export function airportService(t: Tags): 'security_check' | 'baggage_claim' | 'dog_toilet' | null {
  if (isPrivate(t)) return null
  for (const v of [t.aeroway, t.amenity, t.room]) {
    if (v === 'security_check' || v === 'security_checkpoint') return 'security_check'
    if (v === 'baggage_claim' || v === 'baggage_reclaim') return 'baggage_claim'
  }
  if (['room', 'area', 'yes'].includes(t.indoor ?? '')) {
    if (t.name === 'Baggage Claim' || t.name === 'Baggage Reclaim') return 'baggage_claim'
    if (t.description === 'Airport security checkpoint') return 'security_check'
  }
  if (t.amenity === 'dog_toilet' && t.location === 'indoor' && t.level !== undefined) return 'dog_toilet'
  return null
}

/** The kinds mappers name rather than tag: "TSA Checkpoint", "Delta Sky Club". Airports only. */
export function serviceNamed(name: string): DirectoryCategory | null {
  const s = name.toLowerCase()
  const has = (...words: string[]) => words.some((w) => s.includes(w))
  if (has('baggage claim', 'baggage carousel', 'bag claim', 'baggage reclaim')) return 'baggage'
  if (has('security', 'checkpoint', 'tsa ', 'tsa-', 'screening') || s === 'tsa') return 'security'
  if (has('check-in', 'check in', 'checkin', 'ticketing', 'ticket counter')) return 'checkin'
  if (has('lounge', 'sky club', 'admirals club', 'united club', 'centurion', 'clubhouse', 'polaris')) return 'lounges'
  return null
}

/** A gate as its sign reads: "B22", and "Gate 7" for a bare number. */
export function gateLabel(t: Tags): string | null {
  const clean = (raw?: string) => {
    const text = (raw ?? '').trim().replace(/^gate /i, '').trim().replaceAll(';', '/')
    return !text ? null : /^\d+$/.test(text) ? `Gate ${text}` : text
  }
  const name = clean(t.name), ref = clean(t.ref)
  if (name && name.length <= 8) return name
  return ref ?? name
}

/** "LGA Terminal B" and "Terminal C" are bus stops' names in OpenStreetMap: say which it is. */
export function busStopName(name: string): string {
  const place = name.trim().replace(/^[A-Z]{3} (?=Terminal\b)/, '')
  return /stop$/i.test(place) ? place : `${place} Bus Stop`
}

/** What a station or stop is on: "AirTrain JFK", or a bus stop's routes ("M60 SBS, Q70 SBS"). */
export function transitDetail(t: Tags): string | undefined {
  const side = landside(t)
  if (side !== 'rail_station' && side !== 'bus_station') return undefined
  const raw = t.highway === 'bus_stop' ? t.route_ref ?? t.network : t.network
  const parts = (raw ?? '').split(/[;,]/).map((s) => s.trim().replace('-SBS', ' SBS')).filter(Boolean)
  return parts.length ? parts.join(', ') : undefined
}

function placeName(t: Tags): string | null {
  const name = t.name?.trim().replace(/\s+/g, ' ')
  if (name) return t.highway === 'bus_stop' ? busStopName(name) : name
  const service = airportService(t)
  if (service) return (service === 'security_check' ? 'Security Checkpoint' : service === 'baggage_claim' ? 'Baggage Claim' : 'Pet Relief Area') + (t.ref ? ` ${t.ref}` : '')
  if (t.amenity === 'toilets') return 'Restroom'
  if (t.amenity === 'atm') return 'ATM'
  if (t.amenity === 'bureau_de_change') return 'Currency Exchange'
  return null
}

function categoryOf(t: Tags, name: string): { category: DirectoryCategory; kind?: string } {
  const service = airportService(t)
  if (t.shop) return { category: 'shops', kind: t.shop }
  if (service) return { category: service === 'security_check' ? 'security' : service === 'baggage_claim' ? 'baggage' : 'services', kind: service }
  const named = serviceNamed(name)
  const kind = t.amenity ?? t.tourism ?? t.room
  if (kind === 'lounge') return { category: 'lounges', kind }
  // "Air France Lounge" is tagged a restaurant; it's a lounge to a traveller.
  if (kind && FOOD.has(kind)) return { category: named === 'lounges' ? 'lounges' : 'food', kind }
  if (kind === 'toilets') return { category: 'restrooms', kind }
  if (kind === 'information') return { category: 'info', kind }
  return { category: named ?? 'services', kind }
}

/** Lots no traveller parks in; the name always says so. */
export function isBehindTheScenes(name: string): boolean {
  return /impound|employee|staff|police|rikers|staging|hold lot|holding lot|livery|crew|authorized|contractor|closed\)|equipment|tow |towing|cargo|permit/i.test(name)
}

/** The terminals a stop, curb or car park names: "Terminal C Bus Stop", "Terminals 5 6". */
export function terminalsServed(name: string): string[] {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const i = words.findIndex((w) => /^terminals?$/i.test(w))
  if (i < 0) return []
  const rest = words.slice(i + 1)
  if (/^terminal$/i.test(words[i])) return rest.length ? [`Terminal ${rest[0]}`] : []
  const short = rest.findIndex((w) => w.length > 2)
  return (short < 0 ? rest : rest.slice(0, short)).map((w) => `Terminal ${w}`)
}

const real = (ps: (Point | null)[] | undefined) => (ps ?? []).filter((p): p is Point => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon))
const isClosed = (ps: Point[]) => ps.length >= 4 && ps[0].lat === ps[ps.length - 1].lat && ps[0].lon === ps[ps.length - 1].lon

function ringsOf(e: OsmElement): Point[][] {
  if (e.type === 'way') { const ps = real(e.geometry); return isClosed(ps) ? [ps] : [] }
  if (e.type !== 'relation') return []
  return outlinesOf((e.members ?? []).filter((m) => (m.role || 'outer') === 'outer').flatMap((m) => runsOf(m.geometry ?? [])))
}

/** Where a place goes on the map: a point, the middle of a line, or inside an outline. */
export function pointOf(e: OsmElement): Point | null {
  if (e.type === 'node') return Number.isFinite(e.lat) && Number.isFinite(e.lon) ? { lat: e.lat!, lon: e.lon! } : null
  const ring = ringsOf(e).sort((a, b) => b.length - a.length)[0]
  const line = ring ? ring.slice(0, -1) : real(e.geometry)
  if (!line.length) return null
  if (!ring) return line[Math.floor(line.length / 2)]
  const mean = { lat: line.reduce((s, p) => s + p.lat, 0) / line.length, lon: line.reduce((s, p) => s + p.lon, 0) / line.length }
  if (inside(mean, ring)) return mean
  const far = (p: Point) => metresBetween({ latitude: p.lat, longitude: p.lon }, { latitude: mean.lat, longitude: mean.lon })
  return line.reduce((best, p) => (far(p) < far(best) ? p : best))
}

const at = (p: Point) => ({ latitude: p.lat, longitude: p.lon })
const round = (n: number) => Math.round(n * 1e6) / 1e6

interface Terminal { id: number; name: string | null; rings: Point[][]; storeys: number }

const touches = (a: Terminal, b: Terminal) =>
  a.rings.some((r) => b.rings.some((s) => r.some((p) => inside(p, s) || metresToRing(at(p), s) < 15) || s.some((p) => inside(p, r) || metresToRing(at(p), r) < 15)))

/** What a traveller calls each outline: LaGuardia's "Eastern Concourse" and its bridge are Terminal
 *  B. One touching two terminals keeps its own name. */
function labelTerminals(terminals: Terminal[]): Map<Terminal, string> {
  const own = (t: Terminal) => {
    const d = terminalDesignation(t.name)
    if (!t.name || !d) return null
    const words = t.name.split(' ')
    // "New Terminal 1" is a building of its own.
    return words[0].toLowerCase() === 'terminal' && words[1]?.toLowerCase() === d ? `Terminal ${words[1]}` : t.name
  }
  const labels = new Map<Terminal, string>()
  for (const t of terminals) { const l = own(t); if (l) labels.set(t, l) }
  const named = new Map(labels)
  const touching = new Map(terminals.map((a) => [a, terminals.filter((b) => b !== a && touches(a, b))]))
  for (const t of terminals) {
    if (named.has(t)) continue
    const reached = new Set<Terminal>([t])
    let edge = [t]
    const names = new Set<string>()
    for (let step = 0; step < 2 && !names.size; step++) {
      edge = [...new Set(edge.flatMap((x) => touching.get(x)!))].filter((x) => !reached.has(x))
      for (const x of edge) { reached.add(x); const n = named.get(x); if (n) names.add(n) }
    }
    const label = names.size === 1 ? [...names][0] : t.name
    if (label) labels.set(t, label)
  }
  return labels
}

const isOpenTerminal = (t: Tags) =>
  t.aeroway === 'terminal' && !t.indoor && !['disused', 'construction', 'demolished'].includes(t.building ?? '') && !isPrivate(t) && !/^former /i.test(t.name ?? '')

export interface AirportConfig { code: string; latitude: number; longitude: number; radius: number; osmBase: string }

/** One airport's directory from its elements. Places are listed only where OpenStreetMap maps
 *  them; a floor is given only where it is reported, never guessed. */
export function buildAirport(raw: OsmElement[], config: AirportConfig): AirportData {
  const byId = new Map<string, OsmElement>()
  for (const e of raw) { const k = `${e.type}/${e.id}`; if (e.tags && !byId.has(k)) byId.set(k, e) }
  // In id order, so the same map gives the same file whatever order the cells were read in.
  const elements = [...byId.values()].sort((a, b) => a.type.localeCompare(b.type) || a.id - b.id)

  const terminals: Terminal[] = elements.filter((e) => e.type !== 'node' && isOpenTerminal(e.tags!))
    .map((e) => ({ id: e.id, name: e.tags!.name ?? null, rings: ringsOf(e), storeys: Number(e.tags!['building:levels']) || 0 }))
    .filter((t) => t.rings.length)
  const labels = labelTerminals(terminals)
  const outlines: AirportOutline[] = terminals.flatMap((t) => {
    const terminal = labels.get(t)
    return terminal ? t.rings.map((r) => ({ terminal, ring: r.map((p) => [round(p.lon), round(p.lat)] as [number, number]) })) : []
  })
  const home = (p: Point, reach: number) => ownerOf(at(p), outlines, reach)

  // Mappers count floors from 0 in some terminals and from 1 in others. A mapped ground floor (0)
  // settles it, unless a shop or eatery stands on the number of floors the building has: LaGuardia's
  // Terminal B has 4 floors and a food hall on "4", so its 4 is the sign's 4.
  const zero = new Set<string>()
  const top = new Map<string, number>()
  for (const e of elements) {
    const p = pointOf(e), levels = levelsOf(e.tags!)
    const t = p && levels.length ? home(p, 1.5) : null
    if (!t) continue
    if (levels.includes(0)) zero.add(t)
    if (e.tags!.shop || FOOD.has(e.tags!.amenity ?? '')) top.set(t, Math.max(top.get(t) ?? 0, ...levels))
  }
  for (const t of terminals) {
    const label = labels.get(t)
    if (label && t.storeys && (top.get(label) ?? 0) >= t.storeys) zero.delete(label)
  }
  // What the signs themselves say (`level:ref`) comes before any counting.
  const signed = new Map<string, { refs: Record<number, string>[]; floors: number[] }>()
  for (const e of elements) {
    const p = pointOf(e), levels = levelsOf(e.tags!)
    const t = p && levels.length ? home(p, 1.5) : null
    if (!t) continue
    const of = signed.get(t) ?? { refs: [], floors: [] }
    of.refs.push(floorRefs(e.tags!))
    of.floors.push(...levels)
    signed.set(t, of)
  }
  const names = new Map([...signed].map(([t, { refs, floors }]) => [t, floorNames(refs, floors)]))
  /** Floors as the terminal's signs count them, with the signs that aren't numbers. */
  const signFloors = (levels: number[], terminal: string | null): Pick<AirportPlace, 'floors' | 'signs'> => {
    const signs: Record<string, string> = {}
    const floors = levels.map((l) => {
      const sign = terminal ? names.get(terminal)?.get(l) : undefined
      if (sign && /^\d+$/.test(sign)) return Number(sign)
      const floor = l >= 0 && terminal && zero.has(terminal) ? l + 1 : l
      if (sign) signs[floor] = sign
      return floor
    })
    return { floors, signs: Object.keys(signs).length ? signs : undefined }
  }

  const gates: AirportPlace[] = [], places: AirportPlace[] = [], ground: AirportPlace[] = []
  const id = (e: OsmElement) => `${e.type[0]}${e.id}`
  const near = (a: AirportPlace, p: Point, m: number) => metresBetween(a, at(p)) < m
  const row = (e: OsmElement, p: Point, name: string, category: DirectoryCategory, more: Partial<AirportPlace>): AirportPlace => {
    const out: AirportPlace = { id: id(e), name, category, latitude: round(p.lat), longitude: round(p.lon) }
    for (const [k, v] of Object.entries(more)) if (v !== undefined && !(Array.isArray(v) && !v.length)) Object.assign(out, { [k]: v })
    return out
  }
  const reach = config.radius + GROUND_REACH_M

  for (const e of elements) {
    const t = e.tags!, p = pointOf(e)
    if (!p || metresBetween(config, at(p)) > reach) continue
    if (t.aeroway === 'gate') {
      const name = gateLabel(t)
      if (!name) continue
      const terminal = home(p, 150)
      // An inferred floor is a guess (from a jet bridge or the gates around it): not stated.
      const { floors = [], signs } = t['level:inferred'] ? {} : signFloors(levelsOf(t), terminal)
      const twin = gates.find((g) => g.name === name && (g.terminal ?? null) === terminal && near(g, p, SAME_GATE_M))
      if (twin) {
        const all = [...new Set([...(twin.floors ?? []), ...floors])].sort((a, b) => a - b)
        if (all.length) twin.floors = all
        if (signs) twin.signs = { ...twin.signs, ...signs }
      } else gates.push(row(e, p, name, 'gates', { terminal: terminal ?? undefined, floors, signs }))
      continue
    }
    const side = landside(t)
    if (side && !levelsOf(t).length && !t.indoor) {
      if (isPrivate(t)) continue
      const generic = side === 'taxi' ? 'Taxi' : side === 'pickup' ? 'Pick-up' : side === 'car_rental' ? 'Rental Cars'
        // Beside a terminal only: further out it is as likely a hotel's.
        : side === 'parking_garage' && home(p, 250) ? 'Parking Garage' : null
      const name = placeName(t) ?? generic
      if (!name || isBehindTheScenes(name)) continue
      const category: DirectoryCategory = side === 'parking' || side === 'parking_garage' ? 'parking' : side === 'rail_station' || side === 'bus_station' ? 'transit' : 'ground'
      const detail = transitDetail(t)
      // One row to look up per name, kind and line: Newark's AirTrain stop and the railway station
      // of the same name are two.
      if (ground.some((g) => g.name === name && g.category === category && g.detail === detail)) continue
      ground.push(row(e, p, name, category, { detail, kind: side, serves: terminalsServed(name) }))
      continue
    }
    const service = airportService(t)
    if (isPrivate(t) || t.shop === 'mall' || t.highway === 'elevator') continue
    if (t.amenity && NOISE.has(t.amenity) && !service) continue
    const name = placeName(t)
    if (!name) continue
    const { category, kind } = categoryOf(t, name)
    // A plain named room isn't a place to look up, unless its name says what it's for.
    if (!t.shop && !t.amenity && !service && t.tourism !== 'information' && !(t.indoor && category !== 'services')) continue
    const levels = levelsOf(t)
    if (!levels.length && !t[WITHIN_TERMINAL] && !service) continue
    const terminal = home(p, 1.5)
    if (!terminal) continue
    places.push(row(e, p, name, category, { terminal, kind, ...signFloors(levels, terminal) }))
  }

  // One place mapped twice: the same name a shopfront away. The copy with a floor is kept.
  places.sort((a, b) => Number(!a.floors) - Number(!b.floors))
  const kept: AirportPlace[] = []
  for (const p of places) {
    const twin = kept.some((k) => nameKey(k.name) === nameKey(p.name) && metresBetween(k, p) < SAME_PLACE_M && (!p.floors || String(k.floors) === String(p.floors)))
    if (!twin) kept.push(p)
  }
  const known = new Set(outlines.map((o) => o.terminal))
  for (const g of ground) { g.serves = g.serves?.filter((s) => known.has(s)); if (!g.serves?.length) delete g.serves }
  return {
    airport: config.code,
    osmBase: config.osmBase,
    license: '© OpenStreetMap contributors, ODbL 1.0 (https://opendatacommons.org/licenses/odbl/1-0/)',
    outlines,
    places: [...gates, ...kept, ...ground],
  }
}
