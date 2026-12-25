// The airport-wide directory for JFK, LaGuardia and Newark: every terminal's gates, places and ways
// in and out, from OpenStreetMap (public/indoor/<code>.json, built by scripts/build-nyc-airports.ts),
// merged with the labels Mapbox's floor plans carry. Matches the iPhone app's directory
// (IndoorDirectoryListing, IndoorPOI.matches, IndoorViewModel.directoryRows).
import { levelText, withSigns } from './airportSigns'
import { DIRECTORY_ORDER, DIRECTORY_TITLES, metresBetween, type DirectoryCategory } from './mapboxIndoor'

export interface AirportPlace {
  id: string
  name: string
  category: DirectoryCategory
  latitude: number
  longitude: number
  /** The terminal it's in, as signs name it. */
  terminal?: string
  /** The terminals a stop, curb or car park is named for; it isn't in them, but belongs under each. */
  serves?: string[]
  /** What a stop is on: "AirTrain JFK", "M60 SBS, Q70 SBS". */
  detail?: string
  /** Floors as the terminal's signs count them. Absent when nobody has mapped one. */
  floors?: number[]
  /** What signs call a floor whose number isn't what they say (`level:ref`): { "3.5": "3A" }. */
  signs?: Record<string, string>
  /** OpenStreetMap's own word for it ("cafe"), for search. */
  kind?: string
}

export interface AirportOutline { terminal: string; ring: [number, number][] }

export interface AirportData {
  airport: string
  /** When OpenStreetMap was read (UTC). */
  osmBase: string
  license: string
  outlines: AirportOutline[]
  places: AirportPlace[]
}

/** The airports with a directory file. */
export const DIRECTORY_AIRPORTS = new Set(['JFK', 'LGA', 'EWR'])

// ---------- geometry
interface LatLon { latitude: number; longitude: number }
type Ring = { lat: number; lon: number }[] | [number, number][]
const xy = (p: Ring[number]): [number, number] => (Array.isArray(p) ? p : [p.lon, p.lat])

export function inRing(p: LatLon, ring: Ring): boolean {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = xy(ring[i]), [bx, by] = xy(ring[j])
    if ((ay > p.latitude) !== (by > p.latitude) && p.longitude < ((bx - ax) * (p.latitude - ay)) / (by - ay) + ax) hit = !hit
  }
  return hit
}

/** Metres from a point to a ring's wall. */
export function metresToRing(p: LatLon, ring: Ring): number {
  const ky = 111_195, kx = ky * Math.cos((p.latitude * Math.PI) / 180)
  let best = Infinity
  for (let i = 0; i + 1 < ring.length; i++) {
    const [ax, ay] = xy(ring[i]), [bx, by] = xy(ring[i + 1])
    const x1 = (ax - p.longitude) * kx, y1 = (ay - p.latitude) * ky, dx = (bx - ax) * kx, dy = (by - ay) * ky
    const len = dx * dx + dy * dy
    const t = len ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / len)) : 0
    best = Math.min(best, Math.hypot(x1 + t * dx, y1 + t * dy))
  }
  return best
}

const boxArea = (ring: [number, number][]) => {
  let twice = 0
  const [ox, oy] = ring[0]
  for (let i = 0; i + 1 < ring.length; i++) twice += (ring[i][0] - ox) * (ring[i + 1][1] - oy) - (ring[i + 1][0] - ox) * (ring[i][1] - oy)
  return Math.abs(twice)
}

/** The terminal a point is in: the smallest outline holding it, else the nearest wall within `reach`
 *  metres (a gate on a pier drawn outside the walls). */
export function ownerOf(p: LatLon, outlines: AirportOutline[], reach = 150): string | null {
  let holding: AirportOutline | null = null
  for (const o of outlines) if (inRing(p, o.ring) && (!holding || boxArea(o.ring) < boxArea(holding.ring))) holding = o
  if (holding) return holding.terminal
  let best: string | null = null, nearest = reach
  for (const o of outlines) {
    const d = metresToRing(p, o.ring)
    if (d < nearest) { nearest = d; best = o.terminal }
  }
  return best
}

/** Whether two areas share any ground. */
export function ringsMeet(a: [number, number][], b: [number, number][]): boolean {
  const p = ([longitude, latitude]: [number, number]) => ({ latitude, longitude })
  if (inRing(p(a[0]), b) || inRing(p(b[0]), a)) return true
  const side = (o: [number, number], q: [number, number], r: [number, number]) => Math.sign((q[0] - o[0]) * (r[1] - o[1]) - (q[1] - o[1]) * (r[0] - o[0]))
  for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
    for (let k = 0, l = b.length - 1; k < b.length; l = k++) {
      if (side(a[j], a[i], b[l]) !== side(a[j], a[i], b[k]) && side(b[l], b[k], a[j]) !== side(b[l], b[k], a[i])) return true
    }
  }
  return false
}

// ---------- names
/** "4" for "Terminal 4", "b" for "Terminal B East Pedestrian Bridge". */
export function terminalDesignation(name: string | null | undefined): string | null {
  return /(?:^|[^\p{L}\p{N}])terminal[^\p{L}\p{N}]+([\p{L}\p{N}]+)/iu.exec(name ?? '')?.[1].toLowerCase() ?? null
}

/** The same name however it's written: "Gate B22" and "B22", "Dunkin'" and "Dunkin". */
export const nameKey = (name: string) =>
  name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/^gate\s+/, '').replace(/[^\p{L}\p{N}]/gu, '')

// ---------- loading
const loaded = new Map<string, AirportData>()
const loading = new Map<string, Promise<AirportData | null>>()
const retryAt = new Map<string, number>()
const RETRY_MS = 30_000

function isAirportData(v: unknown, code: string): v is AirportData {
  const d = v as AirportData | null
  return !!d && typeof d === 'object' && d.airport === code && Array.isArray(d.outlines) && Array.isArray(d.places)
}

/** An airport's directory: downloaded once a visit. A failure is tried again, not remembered. */
export function loadAirport(code: string): Promise<AirportData | null> {
  const have = loaded.get(code)
  if (have) return Promise.resolve(have)
  if (!DIRECTORY_AIRPORTS.has(code) || Date.now() < (retryAt.get(code) ?? 0)) return Promise.resolve(null)
  const running = loading.get(code)
  if (running) return running
  const job = (async () => {
    try {
      const res = await fetch(`/indoor/${code.toLowerCase()}.json`, { signal: AbortSignal.timeout(15_000) })
      const data: unknown = res.ok ? await res.json() : null
      if (!isAirportData(data, code)) throw new Error('not an airport file')
      loaded.set(code, data)
      return data
    } catch {
      retryAt.set(code, Date.now() + RETRY_MS)
      return null
    }
  })().finally(() => { loading.delete(code) })
  loading.set(code, job)
  return job
}

// ---------- rows
/** One line of any venue's directory. */
export interface DirectoryItem {
  key: string
  name: string
  category: DirectoryCategory
  /** "Level 3", or empty when the floor isn't known. */
  floorLabel: string
  latitude: number
  longitude: number
  terminal?: string
  serves?: string[]
  detail?: string
  kind?: string
  /** Mapbox floor to switch to, for airports. */
  floorId?: string
  /** The floor numbers signs use, for finding Mapbox's floor when it isn't known. */
  floors?: number[]
  /** Signs that aren't the floor's number: { "3.5": "3A" }. */
  signs?: Record<string, string>
  /** OpenStreetMap level to switch to, for stations and malls. */
  level?: number
  /** From a plan label: part of the building, not a business (isFacility). */
  facility?: boolean
}

/** A named label on Mapbox's floor plan. */
export interface PlanLabel {
  name: string
  category: DirectoryCategory
  latitude: number
  longitude: number
  floorId?: string
  /** The floor button's text for that floor; absent until the floor has loaded. */
  floorName?: string
  facility?: boolean
}

export function floorsLabel(floors: number[] | undefined, signs: Record<string, string> = {}): string {
  return floors?.length ? levelText(floors.map((f) => signs[f] ?? (f < 0 ? `B${-f}` : String(f))).join(', ').replace(/, L(?=\d)/g, ', ')) : ''
}

/** Rows that are part of the airport, with no business to look up: the same ones as on the plan
 *  (isFacility). Rental car desks are businesses; the taxi line beside them isn't. */
const FACILITIES = new Set<DirectoryCategory>(['gates', 'checkin', 'security', 'baggage', 'restrooms', 'info', 'transit', 'parking'])
const FACILITY_KINDS = new Set(['atm', 'dog_toilet', 'taxi', 'pickup'])
export const isFacilityRow = (i: DirectoryItem): boolean => i.facility ?? (FACILITIES.has(i.category) || FACILITY_KINDS.has(i.kind ?? ''))

/** The names a row's label can have: "A1/A2" is one stand with two gates, and answers to either. */
const labelNames = (r: { name: string; category: DirectoryCategory }) => new Set((r.category === 'gates' ? r.name.split('/') : [r.name]).map(nameKey))
/** Gates are labelled at the door by one and at the stand by the other. */
const labelReach = (c: DirectoryCategory) => (c === 'gates' ? 150 : 60)
/** A stop or curb outside isn't the shop or gate of its name inside. */
export const canHaveLabel = (c: DirectoryCategory) => c !== 'transit' && c !== 'ground' && c !== 'parking'

/** How well a label fits a row, lower better: how far it is, where one on a floor the row says it's
 *  on counts as nearer. Restrooms and shops of one name stand over one another, and the plan draws
 *  them a few metres apart. A label whose floor hasn't loaded may yet be on that floor. */
const SAME_FLOOR_M = 15
/** Whether a row says it's on the floor the plan calls this. */
const onNamedFloor = (row: DirectoryItem, name: string) => !!row.floors?.some((f) => (row.signs?.[f] ?? String(f)) === name)
function misfit(row: DirectoryItem, label: PlanLabel, metres: number): number {
  const may = label.floorId && row.floors?.length && (!label.floorName || onNamedFloor(row, label.floorName))
  return may ? metres - SAME_FLOOR_M : metres
}

/** Adds labels just read to the ones already known. Labels load with the tiles, so a list built from
 *  what's on screen would lose rows as you pan; this one only grows. Returns the same array when
 *  there's nothing new. */
export function addPlanLabels(known: PlanLabel[], fresh: PlanLabel[]): PlanLabel[] {
  const byName = new Map<string, PlanLabel[]>()
  const slot = (l: PlanLabel) => `${nameKey(l.name)}|${l.floorId ?? ''}`
  for (const l of known) byName.set(slot(l), [...(byName.get(slot(l)) ?? []), l])
  const added: PlanLabel[] = []
  // A label can load before the floor it's on, whose name is then filled in.
  const named = new Map<PlanLabel, PlanLabel>()
  for (const l of fresh) {
    const same = byName.get(slot(l)) ?? []
    // One label in two tiles. Any farther and it's the next door of the same name, kept so that a
    // row is matched with the nearer one whichever loaded first.
    const twin = same.find((k) => metresBetween(k, l) < 5)
    if (twin) {
      if (l.floorName && !twin.floorName) named.set(twin, { ...twin, floorName: l.floorName })
      continue
    }
    byName.set(slot(l), [...same, l])
    added.push(l)
  }
  if (!added.length && !named.size) return known
  return [...known, ...added].map((l) => named.get(l) ?? l)
}

/** The airport's rows: every mapped place, each joined by the plan's own label for it (which knows
 *  the floor), then the labels OpenStreetMap doesn't have (checkpoints, carousels). A label stands
 *  for the mapped place of its name it fits best, one each, so a second Hudson keeps its own row. */
export function airportRows(data: AirportData | null, labels: PlanLabel[]): DirectoryItem[] {
  const rows: DirectoryItem[] = (data?.places ?? []).map((p) => ({ ...p, signs: withSigns(`${data!.airport} ${p.terminal}`, p.floors, p.signs) })).map((p) => ({
    key: p.id, name: p.name, category: p.category, floorLabel: floorsLabel(p.floors, p.signs), latitude: p.latitude, longitude: p.longitude,
    terminal: p.terminal, serves: p.serves, detail: p.detail, kind: p.kind, floors: p.floors, signs: p.signs,
  }))
  const byName = new Map<string, DirectoryItem[]>()
  for (const r of rows) {
    if (!canHaveLabel(r.category)) continue
    for (const k of labelNames(r)) byName.set(k, [...(byName.get(k) ?? []), r])
  }
  const pairs: { label: PlanLabel; row: DirectoryItem; misfit: number }[] = []
  for (const label of labels) {
    for (const row of byName.get(nameKey(label.name)) ?? []) {
      if ((row.category === 'gates') !== (label.category === 'gates')) continue
      const metres = metresBetween(row, label)
      if (metres < labelReach(label.category)) pairs.push({ label, row, misfit: misfit(row, label, metres) })
    }
  }
  // The same answer whatever order the tiles came in.
  pairs.sort((a, b) => a.misfit - b.misfit || (a.label.floorId ?? '').localeCompare(b.label.floorId ?? ''))
  const matched = new Set<PlanLabel>(), taken = new Set<DirectoryItem>()
  for (const { label, row } of pairs) {
    if (matched.has(label) || taken.has(row)) continue
    matched.add(label)
    taken.add(row)
    // Where the plan draws it: OpenStreetMap can have it a shop or two along.
    row.latitude = label.latitude
    row.longitude = label.longitude
    if (label.facility) row.facility = true
    // Not until the floor has loaded: another label may then fit better.
    if (label.floorId && label.floorName) {
      row.floorId = label.floorId
      row.floorLabel = levelText(label.floorName)
    }
  }
  for (const label of labels) {
    if (matched.has(label)) continue
    // The plan can name one gate on two floors (door and holdroom): one row.
    if (label.category === 'gates' && (byName.get(nameKey(label.name)) ?? []).some((r) => r.category === 'gates' && metresBetween(r, label) < 150)) continue
    // Two doors of one place, side by side: one row.
    if (label.floorId && (byName.get(nameKey(label.name)) ?? []).some((r) => r.floorId === label.floorId && metresBetween(r, label) < 15)) continue
    const row: DirectoryItem = {
      key: `plan:${label.name}|${label.floorId ?? ''}|${label.latitude.toFixed(5)},${label.longitude.toFixed(5)}`,
      name: label.category === 'gates' && /^\d+$/.test(label.name) ? `Gate ${label.name}` : label.name,
      category: label.category, floorLabel: label.floorName ? levelText(label.floorName) : '',
      latitude: label.latitude, longitude: label.longitude, floorId: label.floorId, facility: label.facility,
      terminal: (data && ownerOf(label, data.outlines)) || undefined,
    }
    rows.push(row)
    const k = nameKey(label.name)
    byName.set(k, [...(byName.get(k) ?? []), row])
  }
  return rows
}

const listedUnder = (i: DirectoryItem, terminal: string) => i.terminal === terminal || !!i.serves?.includes(terminal)
const counting = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** The terminals with a row, in the order people count them. */
export function terminalsIn(items: DirectoryItem[]): string[] {
  return [...new Set(items.flatMap((i) => (i.terminal ? [i.terminal] : [])))].sort(counting.compare)
}

/** The kinds with a row in `terminal` (null for all), in the directory's order. */
export function categoriesIn(items: DirectoryItem[], terminal: string | null): DirectoryCategory[] {
  const present = new Set(items.filter((i) => !terminal || listedUnder(i, terminal)).map((i) => i.category))
  return DIRECTORY_ORDER.filter((c) => present.has(c))
}

const SYNONYMS: Record<string, string> = {
  bus_station: 'bus stop', rail_station: 'train airtrain', atm: 'cash', bureau_de_change: 'currency money', cafe: 'coffee',
  fast_food: 'food', restaurant: 'food', toilets: 'restroom bathroom toilet', parking_garage: 'garage', pickup: 'pick-up uber lyft', taxi: 'cab',
}

function matchesWords(i: DirectoryItem, words: string[]): boolean {
  const text = [i.name, DIRECTORY_TITLES[i.category], i.category === 'gates' ? 'gate' : '', (i.kind ?? '').replaceAll('_', ' '), SYNONYMS[i.kind ?? ''] ?? '', i.detail ?? '']
    .join(' ').toLowerCase()
  return words.every((w) => text.includes(w))
}

/** Whether a search finds this place: every word in its name, kind or category, so "coffee" finds
 *  a café and "gate b22" the gate labelled "B22". A terminal narrows it: "coffee t4". */
export function matchesQuery(i: DirectoryItem, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length || matchesWords(i, words)) return true
  return [i.terminal, ...(i.serves ?? [])].some((terminal) => {
    const own = terminalDesignation(terminal)
    if (!own) return false
    const rest = [...words]
    const at = rest.findIndex((w, n) => w === 'terminal' && rest[n + 1] === own)
    const short = rest.indexOf(`t${own}`)
    if (at >= 0) rest.splice(at, 2)
    else if (short >= 0) rest.splice(short, 1)
    else return false
    return matchesWords(i, rest)
  })
}

export interface DirectoryGroup { category: DirectoryCategory; items: DirectoryItem[] }

/** Rows by kind. The terminal you're looking at comes first, then names as people count them: gate
 *  9 before gate 10. */
export function directoryGroups(items: DirectoryItem[], f: { query?: string; category?: DirectoryCategory | null; terminal?: string | null; current?: string | null } = {}): DirectoryGroup[] {
  const by = new Map<DirectoryCategory, DirectoryItem[]>()
  for (const i of items) {
    if ((f.category && i.category !== f.category) || (f.terminal && !listedUnder(i, f.terminal)) || !matchesQuery(i, f.query ?? '')) continue
    const list = by.get(i.category)
    if (list) list.push(i)
    else by.set(i.category, [i])
  }
  const elsewhere = (i: DirectoryItem) => (f.current && listedUnder(i, f.current) ? 0 : 1)
  return DIRECTORY_ORDER.filter((c) => by.has(c)).map((category) => ({
    category,
    items: by.get(category)!.sort((a, b) => elsewhere(a) - elsewhere(b) || counting.compare(a.name, b.name) || counting.compare(a.terminal ?? '', b.terminal ?? '') || (a.key < b.key ? -1 : 1)),
  }))
}

/** The line under a row's name: its terminal, where the list covers several and the name doesn't
 *  say, then what a stop is on. */
export function subtitleOf(i: DirectoryItem, showsTerminal: boolean): string {
  const terminal = showsTerminal && i.terminal && !i.name.toLowerCase().includes(i.terminal.toLowerCase()) ? i.terminal : ''
  return [terminal, i.detail].filter(Boolean).join(' · ')
}
