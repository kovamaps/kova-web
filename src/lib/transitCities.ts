// Cities whose lines we know by colour: public/transit/, built by scripts/build-transit.ts from
// OpenStreetMap's route relations. Everywhere else the Transit layer draws the rails, stations,
// ferries and bus stops in the map's own tiles (transitLayers.ts).
import { decodePolyline } from './polyline'

export type TransitMode = 'metro' | 'light_rail' | 'monorail' | 'tram' | 'rail' | 'ferry'
export interface CityLine {
  colour: string
  mode: TransitMode
  /** The services on this stretch: "A", "C", "E". */
  refs: string[]
  network: string
  /** Its place among the `of` colours side by side here. */
  rank: number
  of: number
  /** Google-encoded. */
  path: string
}
export interface CityStation { name: string; lat: number; lon: number; mode: TransitMode; networks: string[]; lines: [ref: string, colour: string][] }
/** `colours`: whose word each colour is (transitBuild.ts, COLOUR_SOURCES). The map doesn't read it. */
export interface TransitCity { id: string; osmBase: string; colours: Record<string, string[]>; lines: CityLine[]; stations: CityStation[] }
export interface CityEntry { id: string; name: string; box: [south: number, west: number, north: number, east: number] }

const BASE = '/transit'
const RETRY_MS = 30_000
let index: Promise<CityEntry[] | null> | null = null
const cities = new Map<string, Promise<TransitCity | null>>()

async function getJSON(path: string): Promise<unknown> {
  const res = await fetch(`${BASE}/${path}`, { signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}
function keep<T>(load: () => Promise<T>, forget: () => void): Promise<T | null> {
  return load().catch(() => { setTimeout(forget, RETRY_MS); return null })
}

export function cityIndex(): Promise<CityEntry[] | null> {
  index ??= keep(async () => {
    const json = (await getJSON('index.json')) as { cities?: CityEntry[] }
    if (!Array.isArray(json?.cities)) throw new Error('not an index')
    return json.cities
  }, () => { index = null })
  return index
}
export function loadCity(id: string): Promise<TransitCity | null> {
  let city = cities.get(id)
  if (!city) cities.set(id, city = keep(async () => {
    const json = (await getJSON(`${id}.json`)) as TransitCity
    if (!Array.isArray(json?.lines) || !Array.isArray(json.stations)) throw new Error('not a city')
    return json
  }, () => cities.delete(id)))
  return city
}

export const overlaps = (c: CityEntry, b: { south: number; west: number; north: number; east: number }) => c.box[0] <= b.north && c.box[2] >= b.south && c.box[1] <= b.east && c.box[3] >= b.west

/** A name short enough for a bullet: "A", "12", "U2", "RWS". London's "Victoria" is a coloured dot. */
export const isBullet = (ref: string) => [...ref].length > 0 && [...ref].length <= 3

/** What a row of badges says, as the image's name: bullets first, then one dot per colour left. */
export function badgeRow(lines: [ref: string, colour: string][], max = 8): string {
  const seen = new Set<string>()
  const bullets = lines.filter(([r]) => isBullet(r)).filter(([r, c]) => !seen.has(r + c) && seen.add(r + c))
  const dots = [...new Set(lines.filter(([r]) => !isBullet(r)).map(([, c]) => c))].filter((c) => !bullets.some((b) => b[1] === c))
  const all = [...bullets.map(([r, c]) => `${r}~${c.slice(1)}`), ...dots.map((c) => `~${c.slice(1)}`)]
  return all.length ? all.slice(0, max).join('|') : ''
}

/** Black letters on a light bullet, as the MTA prints N, Q and R. */
export function inkOn(hex: string): '#000000' | '#ffffff' {
  return luminance(hex) > 0.42 ? '#000000' : '#ffffff'
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** "Babylon" on the LIRR is a branch; "Victoria" in London is a line. A ferry's "PI-H14-BPC" is
 *  nobody's name for it. */
export const lineName = (l: Pick<CityLine, 'refs' | 'network'>): string => l.refs.filter((r) => !isBullet(r) && /[\p{Ll}\p{Lo}]/u.test(r)).slice(0, 3).join(' · ')

export function lineFeatures(c: TransitCity): GeoJSON.Feature[] {
  return c.lines.map((l) => ({
    type: 'Feature', geometry: { type: 'LineString', coordinates: decodePolyline(l.path) },
    // How many line widths to the side: -0.5 and 0.5 for two, -1, 0 and 1 for three.
    properties: { colour: l.colour, mode: l.mode, dim: luminance(l.colour) < 0.04, side: l.rank - (l.of - 1) / 2, badges: badgeRow(l.refs.filter(isBullet).map((r) => [r, l.colour])), name: lineName(l) },
  }))
}
export function stationFeatures(c: TransitCity): GeoJSON.Feature[] {
  return c.stations.map((s, i) => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
    properties: { id: `${c.id}/${i}`, name: s.name, mode: s.mode, badges: badgeRow(s.lines), colour: s.lines[0]?.[1] ?? '#6b7a90', rank: -s.lines.length - (s.mode === 'metro' || s.mode === 'rail' ? 3 : 0) },
  }))
}
