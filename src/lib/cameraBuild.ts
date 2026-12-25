// Turns OpenStreetMap's answers and cities' own camera lists into the rows of public/cameras/. Used
// only by scripts/build-road-cameras.ts; kept here so it is tested.
import type { MapCamera } from './cameraTiles'
import { cameraKind, distanceMeters, isToll, parseCameras, parseDirections, parseMaxspeed, type CameraKind, type OverpassElement } from './roadCameras'

/** Countries where marking or warning of speed cameras is against the law, as the iPhone app has them
 *  (CameraWarningLaw, with its sources). Where the law on apps is disputed the country is listed. */
export const BANNED = ['FR', 'GP', 'MQ', 'GF', 'RE', 'YT', 'DE', 'CH', 'AT', 'BE', 'LU', 'SK', 'TR', 'CY', 'BA']
/** Northern Cyprus and the British bases are drawn on their own. */
const BANNED_NAMES = ['N. Cyprus', 'Dhekelia', 'Akrotiri', 'Cyprus U.N. Buffer Zone']
/** Kept clear on the other side of a border too: outlines at this scale are off by some hundred metres. */
export const BORDER_M = 2000

type Ring = [number, number][]
export interface Countries { features: { properties: Record<string, unknown>; geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon }[] }

const inRing = (x: number, y: number, r: Ring) => {
  let hit = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit
  return hit
}

/** Cameras outside the countries that forbid them, and not within `BORDER_M` of one. */
export function withoutBanned(cameras: MapCamera[], countries: Countries): MapCamera[] {
  const found = new Set<string>()
  const outlines = countries.features.flatMap((f) => {
    // ISO_A2 is "-99" for France, among others; ISO_A2_EH isn't.
    const code = [f.properties.ISO_A2_EH, f.properties.ISO_A2].find((c) => BANNED.includes(String(c)))
    if (!code && !BANNED_NAMES.includes(String(f.properties.NAME))) return []
    if (code) found.add(String(code))
    const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
    // Overseas departments are part of France's outline.
    return polygons.map(([outer]) => {
      const ring = outer as Ring, xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1])
      return { ring, west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) }
    })
  })
  for (const c of BANNED.filter((b) => !['GP', 'MQ', 'GF', 'RE', 'YT'].includes(b))) if (!found.has(c)) throw new Error(`no outline for ${c}`)
  return cameras.filter((c) => {
    const dLat = BORDER_M / 111_000, dLon = dLat / Math.max(0.2, Math.cos((c.lat * Math.PI) / 180))
    return !outlines.some((o) => {
      if (c.lon < o.west - dLon || c.lon > o.east + dLon || c.lat < o.south - dLat || c.lat > o.north + dLat) return false
      if (inRing(c.lon, c.lat, o.ring)) return true
      for (let i = 1; i < o.ring.length; i++) {
        // To the nearest point of each stretch, in units of the border's width.
        const ax = (o.ring[i - 1][0] - c.lon) / dLon, ay = (o.ring[i - 1][1] - c.lat) / dLat, bx = (o.ring[i][0] - c.lon) / dLon, by = (o.ring[i][1] - c.lat) / dLat
        const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)))
        if (Math.hypot(ax + t * dx, ay + t * dy) < 1) return true
      }
      return false
    })
  })
}

const RULES: Record<string, string> = { access: 'Restricted road', mindistance: 'Following distance', maxheight: 'Height limit', maxweight: 'Weight limit', bus_lane: 'Bus lane', stop: 'Stop sign', level_crossing: 'Level crossing', mobile_phone: 'Phone use', seatbelt: 'Seat belts' }

/** OpenStreetMap's cameras, with what the map also shows: other rules (a bus lane, a height limit),
 *  and whether the limit is in mph. Tolls aren't enforcement. */
export function osmMapCameras(elements: OverpassElement[]): MapCamera[] {
  const nodes = new Map(elements.filter((e) => e.type === 'node').map((e) => [e.id, e]))
  const limits = new Map<number, string>(), rules = new Map<number, string>(), names = new Map<number, string>()
  for (const r of elements) {
    if (r.type !== 'relation' || !r.tags) continue
    const rule = r.tags.enforcement?.split(';').map((x) => RULES[x.trim()]).find(Boolean)
    for (const m of r.members ?? []) {
      if (m.type !== 'node' || m.role !== 'device') continue
      if (r.tags.maxspeed) limits.set(m.ref, r.tags.maxspeed)
      if (rule && !cameraKind(r.tags.enforcement)) rules.set(m.ref, rule)
      if (r.tags.name) names.set(m.ref, r.tags.name)
    }
  }
  const known = parseCameras(elements).filter((c) => !isToll(c.kind))
  const out: MapCamera[] = known.map((c) => {
    const id = Number(c.id.slice(1)), tags = nodes.get(id)?.tags ?? {}
    const raw = tags.maxspeed ?? limits.get(id) ?? ''
    const street = tags['addr:street'] ?? tags.name ?? names.get(id)
    return { ...c, name: street, mph: c.maxSpeedKph !== undefined && /mph/i.test(raw), source: 'OpenStreetMap' }
  })
  const seen = new Set(known.map((c) => Number(c.id.slice(1))))
  for (const [id, n] of nodes) {
    if (seen.has(id) || typeof n.lat !== 'number' || typeof n.lon !== 'number') continue
    const rule = rules.get(id) ?? (n.tags?.highway === 'speed_camera' ? RULES[n.tags.enforcement?.trim() ?? ''] : undefined)
    if (!rule) continue
    out.push({ id: `n${id}`, lat: n.lat, lon: n.lon, kind: 'enforcement', headings: parseDirections(n.tags?.direction), name: rule, source: 'OpenStreetMap' })
  }
  // A limit nobody would post is a slip of the keyboard.
  return out.map((c) => (c.maxSpeedKph !== undefined && (c.maxSpeedKph < 5 || c.maxSpeedKph > 200) ? { ...c, maxSpeedKph: undefined, mph: undefined } : c))
}

/** A city's own list says a camera there best; OpenStreetMap's copies of it go. */
export const SAME_CAMERA_M = 60
/** Whether a city's record is of the camera OpenStreetMap has. Mappers tag every camera `speed_camera`, so
 *  a speed camera beside one a city lists as watching the lights (in Canberra, the speed too) is that one:
 *  Alberta's watch no speeds at all. Not the other way: a red-light camera beside a city's speed camera is
 *  its own. */
export const sameKind = (city: CameraKind, osm: CameraKind) => osm === city || (city === 'redLight' && osm === 'fixedRadar')
/** A ticket names a corner, and the pole is up to half a block from it. */
const SAME_CORNER_M = 80

/** What scripts/camera-lists.json says of each list, by file: where and on which day it was read, and its SHA-256. */
export type CameraLists = Record<string, { url: string; read: string; sha256: string }>
/** The files each city's cameras come from. */
export const CITY_LISTS = {
  'City of Chicago': ['chicago-speed.json', 'chicago-red.json'], 'DC Open Data': ['dc.json'], 'City of Edmonton': ['edmonton.json'], 'City of Toronto': ['toronto.json'],
  'City of Calgary': ['calgary.json'], 'ACT Government': ['canberra.json'], 'NYC Open Data': ['nyc-speed.json', 'nyc-red.json'],
} satisfies Partial<Record<MapCamera['source'], string[]>>

/** The day a city's list was read, "2026-12-24": the oldest of its files, by the record in git. `hashOf`
 *  gives the SHA-256 of the file at hand, which has to be the one recorded. */
export function dayRead(lists: CameraLists, files: string[], hashOf?: (file: string) => string): string {
  const days = files.map((f) => {
    const { read: day, sha256 } = lists[f] ?? {}
    if (!day || !/^\d{4}-\d\d-\d\d$/.test(day) || !new Date(`${day}T00:00:00Z`).toJSON()?.startsWith(day)) throw new Error(`camera-lists.json has no day for ${f}: delete ${f} and fetch it again`)
    if (hashOf && hashOf(f) !== sha256) throw new Error(`${f} is not the one camera-lists.json has: delete it and fetch it again`)
    return day
  })
  return days.sort()[0]
}

/** `corners` are New York's: known only to the corner, so a camera somebody mapped there wins. `settled`:
 *  OpenStreetMap's come from the published files and were gone through already. */
export function mergeCameras(cities: MapCamera[], osm: MapCamera[], corners: MapCamera[] = [], settled = false): MapCamera[] {
  const cell = (lat: number, lon: number) => `${Math.floor(lat * 1000)},${Math.floor(lon * 1000)}`
  const near = new Map<string, MapCamera[]>()
  const put = (c: MapCamera) => { const k = cell(c.lat, c.lon); near.set(k, [...(near.get(k) ?? []), c]) }
  const around = (c: MapCamera) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].flatMap((x) => near.get(cell(c.lat + y / 1000, c.lon + x / 1000)) ?? []))
  const out: MapCamera[] = []
  for (const c of cities) {
    // One site can be listed once per lane or approach: it is one pin, facing all of them.
    const same = around(c).find((o) => o.kind === c.kind && o.name === c.name && distanceMeters(o, c) < 5)
    if (same) { same.headings = [...new Set([...same.headings, ...c.headings])].sort((a, b) => a - b); continue }
    const own = { ...c }
    put(own)
    out.push(own)
  }
  for (const c of osm) {
    if (around(c).some((o) => (o.source !== 'OpenStreetMap' ? sameKind(o.kind, c.kind) && distanceMeters(o, c) < SAME_CAMERA_M : !settled && o.kind === c.kind && distanceMeters(o, c) < 3 && o.headings[0] === c.headings[0]))) continue
    put(c)
    out.push(c)
  }
  return [...out, ...corners.filter((c) => !around(c).some((o) => o.kind === c.kind && distanceMeters(o, c) < SAME_CORNER_M))]
}

/** The way a camera faces that checks traffic going this way: towards it. */
const COURSE: Record<string, number> = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 }
export function facingTraffic(bound: string | undefined): number[] {
  // "NB", "SEB", "Northbound".
  const course = COURSE[/^([NS]?[EW]|[NS])(?=B?$|orth|outh|ast|est)/i.exec(bound?.trim() ?? '')?.[1].toUpperCase() ?? '']
  return course === undefined ? [] : [(course + 180) % 360]
}

type Row = Record<string, unknown>
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const at = (lat: unknown, lon: unknown) => {
  const p = { lat: Number(lat), lon: Number(lon) }
  return lat != null && lon != null && Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.lat !== 0 && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 ? p : null
}
/** "5700 BLK MACARTHUR BLVD NW N/B" to "5700 Blk Macarthur Blvd NW". */
const SMALL = /\b(And|At|Between|Near|Of|Westbound|Eastbound|Northbound|Southbound)\b/g
const plain = (s: string) => s.replace(/\s+(?:[NS]?[EW]|[NS])\/?B$/i, '').toLowerCase().replace(/(^|[\s/&-])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\b(Nw|Ne|Sw|Se|Dc(?=-?\d+))(?![a-z])/g, (x) => x.toUpperCase())

/** data.cityofchicago.org 4i42-qv3h (speed) and thvf-6diy (red light). */
export function parseChicago(rows: unknown, kind: CameraKind): MapCamera[] {
  return (rows as Row[]).flatMap((r) => {
    const p = at(r.latitude, r.longitude)
    return p ? [{ id: '', ...p, kind, headings: [r.first_approach, r.second_approach, r.third_approach].flatMap((a) => facingTraffic(text(a))).sort((a, b) => a - b), name: text(r.address) ?? text(r.intersection), source: 'City of Chicago' as const }] : []
  })
}
/** opendata.dc.gov "Automated Safety Cameras"; only those that are on. */
export function parseDC(json: unknown): MapCamera[] {
  return ((json as { features: { properties: Row }[] }).features).flatMap(({ properties: r }) => {
    const p = at(r.CAMERA_LATITUDE, r.CAMERA_LONGITUDE), type = text(r.ENFORCEMENT_TYPE)
    if (!p || !type || r.ACTIVE_STATUS !== 'Active') return []
    const place = text(r.LOCATION_DESCRIPTION), bound = /\s([NS]?[EW]|[NS])\/?B$/i.exec(place ?? '')?.[1]
    const kind: CameraKind = type === 'Speed' ? 'fixedRadar' : type === 'Red Light' ? 'redLight' : 'enforcement'
    const limit = kind === 'fixedRadar' ? parseMaxspeed(`${Number(r.SPEED_LIMIT)} mph`) : undefined
    const street = place && plain(place)
    return [{ id: '', ...p, kind, headings: facingTraffic(bound), ...(limit ? { maxSpeedKph: limit, mph: true } : {}), name: kind === 'enforcement' ? [type, street].filter(Boolean).join(' · ') : street, source: 'DC Open Data' as const }]
  })
}
/** data.edmonton.ca 7fnd-72gr: intersection devices. Alberta has let them watch only the lights since
 *  April 2025, so the speed posted beside each is not one they check, and is not shown. */
export function parseEdmonton(rows: unknown): MapCamera[] {
  return (rows as Row[]).flatMap((r) => {
    const p = at(r.latitude, r.longitude)
    if (!p) return []
    return [{ id: '', ...p, kind: 'redLight' as const, headings: facingTraffic(text(r.travel_direction)), name: [text(r.approach), text(r.cross_street)].filter(Boolean).join(' '), source: 'City of Edmonton' as const }]
  })
}

/** data.calgary.ca dv2f-necx: "Macleod Trail and 12 Avenue S.E.\nDirection: Northbound", also with no line
 *  break, with no "Direction", or as "52 ST & Peigan TR SE SB". They watch the lights, as in Edmonton. */
export function parseCalgary(rows: unknown): MapCamera[] {
  return (rows as Row[]).flatMap((r) => {
    const [lon, lat] = ((r.point as { coordinates?: unknown[] } | undefined)?.coordinates ?? []), p = at(lat, lon), said = text(r.description)
    if (!p || !said) return []
    const way = /(?:\s*Direction\s*:\s*|\s+)((?:north|south|east|west)bound|[NSEW]B)$/i.exec(said)
    return [{ id: '', ...p, kind: 'redLight' as const, headings: facingTraffic(way?.[1]), name: (way ? said.slice(0, way.index) : said).replace(/\s+/g, ' ').trim(), source: 'City of Calgary' as const }]
  })
}
/** open.toronto.ca "Red Light Cameras". The city's speed cameras went when Ontario forbade them in
 *  November 2025. Which approach a camera watches isn't in the file. */
export function parseToronto(json: unknown): MapCamera[] {
  return (json as { features: { properties: Row; geometry: { coordinates: unknown[][] } | null }[] }).features.flatMap(({ properties: r, geometry }) => {
    const [lon, lat] = geometry?.coordinates[0] ?? [], p = at(lat, lon)
    return p ? [{ id: '', ...p, kind: 'redLight' as const, headings: [], name: text(r.NAME)?.replace(/ And /, ' & ').replace(/ \/ Private Access.*$/, ''), source: 'City of Toronto' as const }] : []
  })
}
/** data.act.gov.au 426s-vdu4: Canberra's fixed cameras. The list also has the places a van may stop at,
 *  which are no cameras, and fixed ones since taken down. */
const ACT_KINDS: Record<string, CameraKind> = { 'RED LIGHT AND SPEED CAMERA': 'redLight', 'FIXED ONLY SPEED CAMERA': 'fixedRadar', 'POINT TO POINT CAMERA': 'averageSpeed' }
export function parseCanberra(rows: unknown): MapCamera[] {
  return (rows as Row[]).flatMap((r) => {
    const p = at(r.latitude, r.longitude), kind = ACT_KINDS[text(r.camera_type) ?? ''], place = text(r.location_description)
    if (!p || !kind || r.decommissioned_camera_date) return []
    return [{ id: '', ...p, kind, headings: facingTraffic(/\b(north|south|east|west)bound\b/i.exec(place ?? '')?.[0]), name: place && plain(place).replace(SMALL, (x) => x.toLowerCase()).replaceAll('/', ' / '), source: 'ACT Government' as const }]
  })
}

// ---------- New York

/** New York publishes no list of its cameras, but every ticket one of them writes: "WB ATLANTIC AVE @
 *  CLI" and "NTON ST" (the line is cut at twenty letters). So a corner with tickets lately has one. */
export interface NYCTickets { street_name?: string; intersecting_street?: string; violation_county?: string; n: string; last: string }
/** The city's street centerlines (data.cityofnewyork.us inkn-q76z). */
export interface NYCStreet {
  full_street_name?: string; boroughcode: string; posted_speed?: string
  /** One way as drawn (FT) or against it (TF), both (TW), or closed to cars (NV). */
  trafdir?: string
  the_geom?: { coordinates: [number, number][][] }
}
/** What a ticket calls a corner that the city's street file calls something else, with what that rests
 *  on: scripts/nyc-places.json. `as` gives the file's own names; `at` is a point on the first street,
 *  used only while that street still passes there. */
export interface NYCPlace { boro: string; on: string; by: string; as?: [on: string, by: string]; at?: [lat: number, lon: number]; why: string }

const WORDS: Record<string, string> = {
  AVENUE: 'AVE', AV: 'AVE', STREET: 'ST', BOULEVARD: 'BLVD', BL: 'BLVD', BV: 'BLVD', PARKWAY: 'PKWY', PKW: 'PKWY', PKY: 'PKWY', PY: 'PKWY', EXPRESSWAY: 'EXPWY', EXPY: 'EXPWY', EXPW: 'EXPWY', EXP: 'EXPWY', EP: 'EXPWY',
  PLACE: 'PL', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', CONCOURSE: 'CONC', TURNPIKE: 'TPKE', TNPK: 'TPKE', TPK: 'TPKE', TRPK: 'TPKE', TERR: 'TER', THIRD: '3', SIXTH: '6', SO: 'S', NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', FT: 'FORT', SAINT: 'ST', B: 'BCH', BEACH: 'BCH', TERRACE: 'TER', COURT: 'CT', SQUARE: 'SQ', HIGHWAY: 'HWY',
  PWY: 'PKWY', AVENU: 'AVE', PLAZA: 'PLZ', PLAC: 'PL', CRESCENT: 'CRES', FREEWAY: 'FWY', VILLAGE: 'VLG', EXTENSION: 'EXT', TRWY: 'THRUWAY', BRIDGE: 'BRG', SOUTHWEST: 'SW', PT: 'POINT', WOODHVN: 'WOODHAVEN', RHNLNDR: 'RHINELANDER', GR: 'GRAND', WILLIAMSBRDG: 'WILLIAMSBRIDGE',
}
/** One spelling for a street however either file writes it: "E 149TH ST" and "E  149 ST". */
export function streetKey(raw: string): string {
  const words = raw.toUpperCase().replace(/\(.*?\)|\(.*$/g, ' ').replace(/[.,'’]/g, '').replace(/-/g, ' ').replace(/\b(\d+)(ST|ND|RD|TH)\b/g, '$1').split(/\s+/).filter(Boolean)
  // "B 116 ST" is a beach's; "AVE B" is a letter. "EASTERN" stays itself.
  return words.map((w, i) => (w === 'B' && !/^\d/.test(words[i + 1] ?? '') ? w : WORDS[w] ?? w)).join('')
}
const BOROUGH: Record<string, string> = { MN: '1', NY: '1', BX: '2', BK: '3', K: '3', QN: '4', Q: '4', ST: '5', R: '5' }

/** The street, the one it crosses, and the traffic's way, from a ticket's two cut-off lines. */
export function ticketCorner(a: string, b = ''): { ways: [string, string][]; bound?: string } | null {
  // Twenty letters: cut there, perhaps in a word. Fewer: a space was.
  const joined = a.length >= 20 ? [`${a}${b}`, `${a} ${b}`] : [`${a} ${b}`]
  const bound = /^[NS]?([NSEW])\/?B\s/.exec(a)?.[1] ?? /\(([NSEW])\/B\)?/.exec(joined[0])?.[1]
  // "QUEENS MIDTOWN EXPRESSWAY. 58TH AVENUE" is a corner too; with a dash it's a block (ticketBlock).
  const ways = joined.flatMap((x): [string, string][] => { const [on, at] = x.replace(/^[NS]?[NSEW]\/?B\s+/, '').split(x.includes('@') || x.includes('-') ? '@' : /(?<=\w{3})\.\s+/); return on?.trim() && at?.trim() ? [[on.trim(), at.trim()]] : [] })
  return ways.length ? { ways, bound } : null
}

/** Tickets that name a block, not a corner: "115 AV. 125 ST - 135 ST" is 115th Avenue between the two. */
export function ticketBlock(a: string, b = ''): { on: string; from: string; to: string; bound?: string } | null {
  for (const x of a.length >= 20 ? [`${a}${b}`, `${a} ${b}`] : [`${a} ${b}`]) {
    if (x.includes('@')) return null
    const m = /^(?:([NSEW])\/?B\s+)?(.+?)\.\s+(.+?)\s*-\s*(.+)$/.exec(x)
    if (m) return { on: m[2].trim(), from: m[3].trim(), to: m[4].trim(), bound: m[1] }
    // "LITTLENECK PWY 61 AV - 57 AV" without the stop, and "E96TH ST - LEXINGTON AVE 1ST AVE".
    const KIND = '(?:AVE?|ST|BLVD|PWY|PKWY|RD)', bare = new RegExp(`^(?:([NSEW])/?B\\s+)?(\\D+? ${KIND}) (\\w+ ${KIND})\\s*-\\s*(.+)$`).exec(x) ?? new RegExp(`^(?:([NSEW])/?B\\s+)?([NSEW]?\\s?\\w+ ${KIND})\\s*-\\s*(\\w+ ${KIND}) (\\w+ ${KIND})$`).exec(x)
    if (bare) return { on: bare[2].trim().replace(/^([EW])(?=\d)/, '$1 '), from: bare[3], to: bare[4].trim(), bound: bare[1] }
  }
  return null
}

/** Names for one street that no spelling rule joins, by borough. */
const ALSO: Record<string, string> = {
  '1|6AVE': 'AVEOFTHEAMERICAS', '1|MALCOLMXBLVD': 'LENOXAVE', '1|ADAMCPOWELLJRBLVD': 'ADAMCLAYTONPOWELLJRBLVD', '1|FDRDR': 'FRANKLINDROOSEVELTDR', '2|CLERMONTPKWY': 'CLAREMONTPKWY', '2|CROSSBRONXEXPWYEXT': 'CROSSBRONXEXPWY', '2|BRONXANDPELHAMPKWY': 'PELHAMPKWY',
  '4|NCONDUITBLVD': 'NCONDUITAVE', '4|BAY32ST': 'BCH32ST',
  // Its service road is a street of its own name.
  '4|LIENSVCRD': 'HORACEHARDINGEXPWY',
}
const KINDS = 'AVE|ST|BLVD|PKWY|EXPWY|PL|RD|DR|LN|CONC|TPKE|TER|CT|SQ|HWY|PLZ|CRES|FWY|LOOP|WAY'
const KIND_END = new RegExp(`^(.{3,}?)(${KINDS})([NSEW]?)$`)
/** One letter more, less, wrong or swapped. */
export function oneSlip(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  const rest = (s: string, n: number) => s.slice(i + n)
  return rest(a, 1) === rest(b, 1) || rest(a, 1) === rest(b, 0) || rest(a, 0) === rest(b, 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(a, 2) === rest(b, 2))
}
/** How far a ticket's street is from one of the city's: 0 the same, up to 3 for a slip that still can
 *  only be it; null when it isn't. A number is never misread: 42nd Street isn't 43rd. `cut` is a name
 *  that ran into the end of the line. */
export function streetSlip(ticket: string, street: string, cut = false): number | null {
  if (ticket === street) return 0
  // "23 ST" for W 23 ST, "HOYT AVE" for Hoyt Ave N, "SHORE PKWY N" for Shore Pkwy.
  const bare = (s: string) => s.replace(/^[NSEW](?=\d)/, '').replace(new RegExp(`(${KINDS}|PARK|VLG)[NSEW]$`), '$1')
  if (/^\d/.test(ticket) && /^[NSEW]\d/.test(street) && street.slice(1) === ticket) return 1
  if (bare(ticket) === bare(street) && (ticket === bare(ticket) || street === bare(street))) return 1
  if (cut && ticket.length >= 4 && street.startsWith(ticket)) return 1
  // No "St" or "Ave" at all: "W 97TH", "MELBOURNE".
  const t = KIND_END.exec(ticket), s = KIND_END.exec(street)
  if (!t && s && s[1] === ticket) return 1
  if ((ticket.match(/\d+/g) ?? []).join() !== (street.match(/\d+/g) ?? []).join()) return null
  if (/\d/.test(ticket)) return null
  // The right name with the wrong kind: Lafayette St for Lafayette Ave.
  if (t && s && t[1] === s[1]) return 2
  if (ticket.length >= 6 && oneSlip(ticket, street)) return 2
  return t && s && t[1].length >= 6 && oneSlip(t[1], s[1]) ? 3 : null
}

/** Tickets fewer than this are a camera on trial, or a slip. */
export const NYC_MIN_TICKETS = 20
const NYC_QUIET_DAYS = 45
/** Two streets named rightly that stop short of each other: a ramp's end, a wide junction. Any further
 *  and a pin on one is no longer at the other. */
const NEAR_MISS_M = 100
/** They meet, for the map's purposes. */
const MEET_M = 40
/** The two lines of a ticket hold this many letters: a name that fills them may go on. */
const CUT_AT = 38
/** As far apart as two halves of one road. Two streets that meet further apart than this meet twice. */
const JUNCTION_M = 100
/** Two meeting places this close, or one long junction: halfway is within 100 m of wherever it is. */
const BETWEEN_M = 200
/** A street signed "eastbound" runs at most this far off east. */
const OFF_COURSE = 60
/** A place we were given must stand on its street. */
const ON_STREET_M = 30
const MAX_SLIPS = 3
/** Whether a ticket has the name somebody looked up. The whole name, or the same with its last word written
 *  out ("COLLEGE ENTR"): a scrap like "SL" is only itself, and not the start of every street in Sl. */
const isPlace = (ticket: string, place: string) => streetKey(ticket) === streetKey(place) || (place.length >= 12 && ticket.startsWith(place) && /^[A-Z]{2}/.test(ticket.slice(place.length - 1)))
/** Longer than this and "between" says too little to put a pin on. */
const BLOCK_M = 900
/** Traffic keeps right: westbound is the north half. */
const SIDE: Record<string, string> = { W: 'N', E: 'S', N: 'E', S: 'W' }
/** `off`: how far the street's traffic there runs from the ticket's way. `inferred`: which of two places it is
 *  was worked out, not written. */
type Hit = [lon: number, lat: number, mph: number, gap: number, off?: number, inferred?: 'its way' | 'halfway']

export function parseNYC(tickets: NYCTickets[], streets: NYCStreet[], kind: CameraKind, places: NYCPlace[] = []): { cameras: MapCamera[]; unplaced: string[]; read: string[] } {
  interface Line { points: [number, number][]; mph: number; way: string }
  const named = new Map<string, Line[]>()
  // The city's rows come in any order, and nothing here may go by it.
  const sorted = streets.map((s) => ({ s, k: `${s.full_street_name}|${s.boroughcode}|${JSON.stringify(s.the_geom?.coordinates)}|${s.posted_speed}|${s.trafdir}` })).sort((a, b) => (a.k < b.k ? -1 : 1))
  for (const { s } of sorted) {
    if (!s.full_street_name || !s.the_geom) continue
    const k = `${s.boroughcode}|${streetKey(s.full_street_name)}`
    const list = named.get(k) ?? []
    for (const points of s.the_geom.coordinates) list.push({ points, mph: Number(s.posted_speed) || 0, way: s.trafdir ?? 'TW' })
    named.set(k, list)
  }
  const KX = 111_320 * Math.cos((40.7 * Math.PI) / 180), KY = 111_320
  /** Where two streets meet, or come within `reach` metres: [lon, lat, posted mph on the first, gap].
   *  Two halves of a wide road, or its main and service roads, meet the other side by side: then it's the one
   *  nearest their middle, and there is a limit only if they all post the same. Two that meet twice (a loop, a
   *  street that turns) are told apart by the ticket's way: an eastbound car is on the half that goes east.
   *  If that leaves two, a block apart at most, it's halfway; further, and nothing says which. */
  const meet = (a: Line[], b: Line[], reach = MEET_M, bound?: string): Hit | 'twice' | null => {
    const found: Hit[] = []
    for (const l of a) for (const [n, [x, y]] of l.points.entries()) {
      let gap = reach
      for (const m of b) for (let i = 1; i < m.points.length; i++) {
        const [p, q] = [m.points[i - 1], m.points[i]], ax = (p[0] - x) * KX, ay = (p[1] - y) * KY
        if (Math.abs(ax) > 2000 || Math.abs(ay) > 2000) continue
        const dx = (q[0] - p[0]) * KX, dy = (q[1] - p[1]) * KY, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)))
        gap = Math.min(gap, Math.hypot(ax + t * dx, ay + t * dy))
      }
      if (gap < reach) found.push([x, y, l.mph, gap, offCourse(l, n, bound)])
    }
    if (!found.length) return null
    const least = Math.min(...found.map((h) => h[3]))
    let best = found.filter((h) => h[3] <= least + 1).sort((p, q) => p[0] - q[0] || p[1] - q[1])
    const spread = () => Math.max(...best.map((h) => metres(h, best[0])))
    let inferred: Hit[5]
    if (spread() > JUNCTION_M) {
      inferred = 'its way'
      const right = best.filter((h) => h[4]! <= OFF_COURSE)
      if (right.length) best = right
      if (spread() > JUNCTION_M) {
        if (best.some((h) => best.some((o) => metres(h, o) > BETWEEN_M))) return 'twice'
        const ends = best.flatMap((h) => best.map((o) => [h, o])).reduce((p, q) => (metres(q[0], q[1]) > metres(p[0], p[1]) + 0.01 ? q : p))
        return halfway(a, ends[0], ends[1], new Set(best.map((h) => h[2]).filter(Boolean)), least)
      }
    }
    const mid: Hit = [best.reduce((n, h) => n + h[0], 0) / best.length, best.reduce((n, h) => n + h[1], 0) / best.length, 0, 0]
    const at = best.reduce((p, h) => (metres(h, mid) < metres(p, mid) - 0.01 ? h : p))
    const limits = new Set(best.map((h) => h[2]).filter(Boolean))
    return [at[0], at[1], limits.size === 1 ? [...limits][0] : 0, least, 0, inferred]
  }
  /** The way traffic runs past a point of a street, in degrees off the ticket's own; 0 when it says none. */
  const offCourse = ({ points, way }: Line, n: number, bound?: string): number => {
    const want = COURSE[bound ?? '']
    if (want === undefined) return 0
    if (way === 'NV') return 180
    const p = points[Math.max(0, n - 1)], q = points[Math.min(points.length - 1, n + 1)]
    const turn = (Math.atan2((q[0] - p[0]) * KX, (q[1] - p[1]) * KY) * 180) / Math.PI, off = (d: number) => Math.abs(((d - want + 540) % 360) - 180)
    return way === 'FT' ? off(turn) : way === 'TF' ? off(turn + 180) : Math.min(off(turn), off(turn + 180))
  }
  /** On the street, halfway between two of its points. */
  const halfway = (on: Line[], p: Hit, q: Hit, limits: Set<number>, gap: number): Hit => {
    const mid: Hit = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 0, 0]
    let best: Hit = p
    for (const l of on) for (let i = 1; i < l.points.length; i++) {
      const near = nearest(l.points[i - 1], l.points[i], mid)
      if (metres(near, mid) < metres(best, mid) - 0.01) best = near
    }
    return [best[0], best[1], limits.size === 1 ? [...limits][0] : 0, gap, 0, 'halfway']
  }
  /** The middle of a block of the street, from `p` to `q`: the spot on it as far from the one as from the other,
   *  wherever the city's line has its points. */
  const midBlock = (on: Line[], p: Hit, q: Hit): Hit => {
    const mid: Hit = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 0, 0], closer = ([x, y]: [number, number]) => metres([x, y, 0, 0], p) ** 2 - metres([x, y, 0, 0], q) ** 2
    let best: Hit | null = null
    for (const l of on) for (let i = 1; i < l.points.length; i++) {
      const [a, b] = [l.points[i - 1], l.points[i]], [s, e] = [closer(a), closer(b)]
      if (s === e || s * e > 0) continue
      const t = s / (s - e), at: Hit = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), l.mph, 0]
      if (metres(at, mid) <= metres(p, q) && (!best || metres(at, mid) < metres(best, mid) - 0.01)) best = at
    }
    // The city's line has a gap there.
    return best ?? halfway(on, p, q, new Set([p[2], q[2]].filter(Boolean)), 0)
  }
  const nearest = (p: [number, number], q: [number, number], at: Hit): Hit => {
    const dx = (q[0] - p[0]) * KX, dy = (q[1] - p[1]) * KY, t = Math.max(0, Math.min(1, ((at[0] - p[0]) * KX * dx + (at[1] - p[1]) * KY * dy) / (dx * dx + dy * dy || 1)))
    return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), 0, 0]
  }
  const metres = (a: Hit, b: Hit) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY)
  const inBorough = new Map<string, string[]>()
  for (const [k, lines] of named) { if (lines.every((l) => l.way === 'NV')) continue /* a footbridge */; const [boro, name] = k.split('|'); inBorough.set(boro, [...(inBorough.get(boro) ?? []), name]) }
  /** The city's streets a ticket's name could be, and how far off each is. */
  const reading = new Map<string, [name: string, slip: number][]>()
  const streetsLike = (boro: string, raw: string, cut: boolean): [string, number][] => {
    const id = `${boro}|${raw}|${cut}`, known = reading.get(id)
    if (known) return known
    const best = new Map<string, number>()
    // "GRAND AVE / BROADWAY" is either; a service road goes by its main road's name.
    const parts = raw.split('/').map((p) => p.trim()).filter((p) => p.length > 2)
    for (const [i, part] of parts.entries()) {
      const whole = streetKey(part), main = whole.replace(/(?:[NSEW]?SVCRD|SERVICERD)$/, '')
      for (const [key, off] of new Map([[main, whole === main ? 0 : 1], [whole, 0]])) for (const ticket of new Set([key, ALSO[`${boro}|${key}`] ?? key])) for (const name of inBorough.get(boro) ?? []) {
        const slip = streetSlip(ticket, name, cut && i === parts.length - 1)
        // A street the borough has by that very name isn't a slip for another.
        if (slip !== null && slip >= 2 && named.has(`${boro}|${ticket}`)) continue
        if (slip !== null && slip + off < (best.get(name) ?? 9)) best.set(name, slip + off)
      }
    }
    reading.set(id, [...best])
    return [...best]
  }
  /** Of a road in two halves (Narrows Rd N and S) the one with the traffic going that way: 0 it is, 1
   *  can't tell, 2 it's the other. */
  const sideOf = (name: string, raw: string, bound?: string) => {
    const side = KIND_END.exec(name)?.[3]
    if (!side || side === KIND_END.exec(streetKey(raw))?.[3]) return 0
    return bound ? (side === bound || side === SIDE[bound] ? 0 : 2) : 1
  }
  /** Where two names nobody could match as written meet: the reading with the fewest slips, unless two
   *  as good are in different places. */
  const likely = (boro: string, on: string, by: string, cut: boolean, bound?: string, only?: string): { hit: Hit; as: string; guess: boolean } | null => {
    const hits: { hit: Hit | null; slips: number; as: string; guess: boolean }[] = []
    for (const [a, i] of streetsLike(boro, on, false)) for (const [b, j] of streetsLike(boro, by, cut)) {
      if (a === b || i + j > MAX_SLIPS || (only && a !== only)) continue
      const near = meet(named.get(`${boro}|${a}`)!, named.get(`${boro}|${b}`)!, i + j <= 1 ? NEAR_MISS_M : MEET_M, bound)
      if (near) hits.push({ hit: near === 'twice' ? null : near, slips: i + j + (sideOf(a, on, bound) + sideOf(b, by)) / 4, as: `${a} x ${b}`, guess: i > 1 || j > 1 || (near !== 'twice' && (near[3] > MEET_M || !!near[5])) })
    }
    const least = Math.min(...hits.map((h) => h.slips)), best = hits.filter((h) => h.slips === least).flatMap((h) => (h.hit ? [{ ...h, hit: h.hit }] : []))
    if (best.length < hits.filter((h) => h.slips === least).length) return null
    best.sort((a, b) => a.hit[3] - b.hit[3])
    if (best.length && best.every((h) => metres(h.hit, best[0].hit) <= NEAR_MISS_M)) return best[0]
    // "Einstein Loop" is Einstein Loop N or S, a block apart on the one parkway.
    const [on1, , at1] = best[0]?.as.split(' ') ?? [], two = best.length === 2 && best[1].as.startsWith(`${on1} x `) && metres(best[0].hit, best[1].hit) <= BETWEEN_M
    return two ? { hit: halfway(named.get(`${boro}|${on1}`)!, best[0].hit, best[1].hit, new Set(best.map((h) => h.hit[2]).filter(Boolean)), best[0].hit[3]), as: `${on1} x ${at1} or ${best[1].as.split(' ')[2]}`, guess: true } : null
  }
  /** Both ends of a block, on one street: "58 ST" may be read as one street at one end and another at the other. */
  const blockEnds = (boro: string, { on, from, to, bound }: NonNullable<ReturnType<typeof ticketBlock>>, cut: boolean): { from: Hit; to: Hit; street: string } | null => {
    const end = (by: string, cut: boolean, only?: string) => likely(boro, on, by, cut, bound, only), street = (x: { as: string }) => x.as.split(' ')[0]
    const [a, b] = [end(from, false), end(to, cut)]
    if (!a || !b) return null
    if (street(a) === street(b)) return { from: a.hit, to: b.hit, street: street(a) }
    const [a2, b2] = [end(from, false, street(b)), end(to, cut, street(a))]
    // Two streets that each have such a block: which one isn't in the ticket.
    if (!a2 === !b2) return null
    return b2 ? { from: a.hit, to: b2.hit, street: street(a) } : { from: a2!.hit, to: b.hit, street: street(b) }
  }
  const latest = Math.max(...tickets.map((t) => Date.parse(t.last)))
  const spots = new Map<string, { at: Hit; name: string; bounds: Set<string>; guess: boolean }>()
  /** `read`: the tickets placed by likeness, and as which streets, to look over after a rebuild. */
  const unplaced: string[] = [], read: string[] = []
  const order = (t: NYCTickets) => `${t.street_name}|${t.intersecting_street ?? ''}|${t.violation_county ?? ''}`
  for (const t of [...tickets].sort((a, b) => (order(a) < order(b) ? -1 : 1))) {
    if (Number(t.n) < NYC_MIN_TICKETS || latest - Date.parse(t.last) > NYC_QUIET_DAYS * 86_400_000) continue
    const label = `${t.street_name}|${t.intersecting_street ?? ''} ${t.n}`, cut = `${t.street_name}${t.intersecting_street ?? ''}`.length >= CUT_AT
    const corner = ticketCorner(t.street_name ?? '', t.intersecting_street), own = BOROUGH[t.violation_county ?? '']
    let hit: Hit | null = null, names: string[] | null = null, guess = false, twice = false
    // As somebody looked it up.
    const said = own && corner ? places.find((p) => BOROUGH[p.boro] === own && corner.ways.some(([on, by]) => isPlace(on, p.on) && isPlace(by, p.by))) : undefined
    if (said) {
      const [a, b] = (said.as ?? [said.on]).map((n) => named.get(`${own}|${streetKey(n)}`))
      if (said.at && a) {
        const at: Hit = [said.at[1], said.at[0], 0, 0]
        if (a.some((l) => l.points.some((p, i) => i > 0 && metres(nearest(l.points[i - 1], p, at), at) <= ON_STREET_M))) hit = at
      } else if (a && b) { const met = meet(a, b, MEET_M, corner!.bound); if (met !== 'twice') hit = met }
      if (hit) { names = [said.on, said.by]; guess = true; read.push(`${label} => looked up, ${(said.as ?? ['a point']).join(' x ')}, ${hit[1].toFixed(5)},${hit[0].toFixed(5)}, best match`) }
      else { unplaced.push(`${label}, looked up but no longer there`); continue }
    }
    // The county is missing or wrong on some: then any borough that has both streets, if they meet.
    if (!hit) for (const boro of own ? [own, ...'12345'.replace(own, '')] : '12345') {
      for (const [on, by] of corner?.ways ?? []) {
        const [a, b] = [on, by].map((n) => { const k = `${boro}|${streetKey(n)}`; return named.get(ALSO[k] ? `${boro}|${ALSO[k]}` : k) })
        const met = a && b ? meet(a, b, MEET_M, corner!.bound) : null
        twice = met === 'twice'
        hit = met === 'twice' ? null : met
        if (twice) break
        if (hit) { names = [on, by]; if (hit[5]) { guess = true; read.push(`${label} => meets twice, ${hit[5] === 'halfway' ? 'halfway' : 'told by its way'}, ${hit[1].toFixed(5)},${hit[0].toFixed(5)}, best match`) } break }
      }
      if (hit || twice) break
    }
    if (twice) { unplaced.push(`${label}, meets twice`); continue }
    // Then as it might have been meant, in its own borough only.
    if (!hit && own) for (const way of corner?.ways ?? []) {
      const found = likely(own, ...way, cut, corner?.bound)
      if (found) { hit = found.hit; names = way; guess = found.guess; read.push(`${label} => ${found.as}, ${Math.round(hit[3])} m apart, ${hit[1].toFixed(5)},${hit[0].toFixed(5)}${guess ? ', best match' : ''}`); break }
    }
    const block = hit ? null : ticketBlock(t.street_name ?? '', t.intersecting_street)
    if (block && own) {
      const ends = blockEnds(own, block, cut)
      if (ends && metres(ends.from, ends.to) <= BLOCK_M) {
        const { from, to, street } = ends
        hit = midBlock(named.get(`${own}|${street}`)!, from, to)
        read.push(`${label} => between, ${Math.round(metres(from, to))} m long, ${hit[1].toFixed(5)},${hit[0].toFixed(5)}`)
        names = [`${block.on} from ${block.from} to ${block.to}`]
      }
    }
    if (!hit || !names) { unplaced.push(label); continue }
    const key = `${hit[0].toFixed(4)},${hit[1].toFixed(4)}`
    const spot = spots.get(key) ?? { at: hit, name: names.map((n) => plain(n.replace(/\s*\(.*$/, '')).replace(/\b(\d+)(St|Nd|Rd|Th)\b|(?<= )(From|To)(?= )/g, (x) => x.toLowerCase())).join(' at '), bounds: new Set<string>(), guess }
    // One ticket that names it as written settles it.
    spot.guess &&= guess
    const bound = corner?.bound ?? block?.bound
    if (bound) spot.bounds.add(bound)
    spots.set(key, spot)
  }
  return {
    cameras: [...spots.values()].map(({ at: [lon, lat, mph], name, bounds, guess }) => ({
      id: '', lat, lon, kind, headings: bounds.size === 1 ? facingTraffic([...bounds][0]) : [], name, source: 'NYC Open Data' as const, ...(guess ? { approx: true } : {}),
      ...(kind === 'fixedRadar' && mph ? { maxSpeedKph: parseMaxspeed(`${mph} mph`), mph: true } : {}),
    })),
    unplaced, read,
  }
}
