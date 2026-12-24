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
export function mergeCameras(cities: MapCamera[], osm: MapCamera[]): MapCamera[] {
  const cell = (lat: number, lon: number) => `${Math.floor(lat * 1000)},${Math.floor(lon * 1000)}`
  const near = new Map<string, MapCamera[]>()
  const put = (c: MapCamera) => { const k = cell(c.lat, c.lon); near.set(k, [...(near.get(k) ?? []), c]) }
  const around = (c: MapCamera) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].flatMap((x) => near.get(cell(c.lat + y / 1000, c.lon + x / 1000)) ?? []))
  const out: MapCamera[] = []
  for (const c of cities) {
    // One site can be listed once per lane or approach.
    if (around(c).some((o) => o.kind === c.kind && o.name === c.name && distanceMeters(o, c) < 5)) continue
    put(c)
    out.push(c)
  }
  for (const c of osm) {
    if (around(c).some((o) => o.kind === c.kind && (o.source !== 'OpenStreetMap' ? distanceMeters(o, c) < SAME_CAMERA_M : distanceMeters(o, c) < 3 && o.headings[0] === c.headings[0]))) continue
    put(c)
    out.push(c)
  }
  return out
}

/** The way a camera faces that checks traffic going this way: towards it. */
const COURSE: Record<string, number> = { N: 0, E: 90, S: 180, W: 270 }
export function facingTraffic(bound: string | undefined): number[] {
  const course = COURSE[bound?.trim()[0]?.toUpperCase() ?? '']
  return course === undefined ? [] : [(course + 180) % 360]
}

type Row = Record<string, unknown>
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const at = (lat: unknown, lon: unknown) => {
  const p = { lat: Number(lat), lon: Number(lon) }
  return lat != null && lon != null && Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.lat !== 0 && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 ? p : null
}
/** "5700 BLK MACARTHUR BLVD NW N/B" to "5700 Blk Macarthur Blvd NW". */
const plain = (s: string) => s.replace(/\s+[NSEW]\/?B$/i, '').toLowerCase().replace(/(^|[\s/&-])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\b(Nw|Ne|Sw|Se)\b/g, (x) => x.toUpperCase())

/** data.cityofchicago.org 4i42-qv3h (speed) and thvf-6diy (red light). */
export function parseChicago(rows: unknown, kind: CameraKind): MapCamera[] {
  return (rows as Row[]).flatMap((r) => {
    const p = at(r.latitude, r.longitude)
    return p ? [{ id: '', ...p, kind, headings: facingTraffic(text(r.first_approach)), name: text(r.address) ?? text(r.intersection), source: 'City of Chicago' as const }] : []
  })
}
/** opendata.dc.gov "Automated Safety Cameras"; only those that are on. */
export function parseDC(json: unknown): MapCamera[] {
  return ((json as { features: { properties: Row }[] }).features).flatMap(({ properties: r }) => {
    const p = at(r.CAMERA_LATITUDE, r.CAMERA_LONGITUDE), type = text(r.ENFORCEMENT_TYPE)
    if (!p || !type || r.ACTIVE_STATUS !== 'Active') return []
    const place = text(r.LOCATION_DESCRIPTION), bound = /\s([NSEW])\/?B$/i.exec(place ?? '')?.[1]
    const kind: CameraKind = type === 'Speed' ? 'fixedRadar' : type === 'Red Light' ? 'redLight' : 'enforcement'
    const limit = kind === 'fixedRadar' ? parseMaxspeed(`${Number(r.SPEED_LIMIT)} mph`) : undefined
    const street = place && plain(place)
    return [{ id: '', ...p, kind, headings: facingTraffic(bound), ...(limit ? { maxSpeedKph: limit, mph: true } : {}), name: kind === 'enforcement' ? [type, street].filter(Boolean).join(' · ') : street, source: 'DC Open Data' as const }]
  })
}
/** data.edmonton.ca 7fnd-72gr: intersection devices, which check speed and the lights. */
export function parseEdmonton(rows: unknown): MapCamera[] {
  return (rows as Row[]).flatMap((r) => {
    const p = at(r.latitude, r.longitude)
    if (!p) return []
    const limit = parseMaxspeed(text(r.posted_speed))
    return [{ id: '', ...p, kind: 'redLight' as const, headings: facingTraffic(text(r.travel_direction)), ...(limit ? { maxSpeedKph: limit } : {}), name: [text(r.approach), text(r.cross_street)].filter(Boolean).join(' '), source: 'City of Edmonton' as const }]
  })
}
