// Speed, red-light and other enforcement cameras for the browsing map, worldwide. The files in
// public/cameras/ are built by scripts/build-road-cameras.ts from OpenStreetMap and the cities that
// publish their own list; the public Overpass servers are too busy to ask on every pan. Cameras in
// countries that forbid marking them are not in the files at all.
import type { CameraKind, RoadCamera } from './roadCameras'

/** One file covers this many degrees each way. */
export const TILE_DEG = 5
/** Kinds in the files, by position: append only. */
export const TILE_KINDS = ['fixedRadar', 'redLight', 'averageSpeed', 'enforcement'] as const satisfies readonly CameraKind[]
/** Who else than OpenStreetMap a camera can come from, by position: append only. */
export const TILE_SOURCES = ['OpenStreetMap', 'City of Chicago', 'DC Open Data', 'City of Edmonton', 'NYC Open Data', 'City of Toronto', 'City of Calgary', 'ACT Government'] as const

/** lat and lon in 1e-5 degrees, kind, limit (km/h; mph when negative; 0 unknown), heading (-1 unknown;
 *  a list where it watches several approaches), then a name (a street) and a source where there is one, and 1 where the place is a best match. */
export type CameraRow = [lat: number, lon: number, kind: number, limit: number, heading: number | number[], name?: string, source?: number, approx?: number]
/** `osmBase` is the time of OpenStreetMap's copy; `asOf` the day each city's own list was read ("2026-12-24"). */
export interface CameraIndex { osmBase: string; asOf?: Partial<Record<(typeof TILE_SOURCES)[number], string>>; tiles: Record<string, number> }

/** The day a source's cameras are from, "Dec 24, 2026"; null when the files don't say, never another's. */
export function cameraDate(index: CameraIndex | null, source: MapCamera['source']): string | null {
  const day = new Date((source === 'OpenStreetMap' ? index?.osmBase : index?.asOf?.[source]) ?? NaN)
  return Number.isNaN(day.getTime()) ? null : day.toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
}

export interface MapCamera extends RoadCamera {
  /** The posted number is in miles per hour. */
  mph?: boolean
  source: (typeof TILE_SOURCES)[number]
  /** Its record names no place that exists as written: this is the nearest to it. */
  approx?: boolean
}

export const KPH_PER_MPH = 1.609344

export const tileKey = (lat: number, lon: number) => `${Math.floor(lat / TILE_DEG)}_${Math.floor(lon / TILE_DEG)}`

/** The files a view needs, at most `max`; none for a view wider than that. */
export function tilesIn(b: { south: number; west: number; north: number; east: number }, max = 6): string[] {
  const r0 = Math.floor(b.south / TILE_DEG), r1 = Math.floor(b.north / TILE_DEG), c0 = Math.floor(b.west / TILE_DEG), c1 = Math.floor(b.east / TILE_DEG)
  if ((r1 - r0 + 1) * (c1 - c0 + 1) > max) return []
  const columns = 360 / TILE_DEG, out = new Set<string>()
  // A map panned past the date line gives longitudes beyond 180.
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.add(`${r}_${((((c + columns / 2) % columns) + columns) % columns) - columns / 2}`)
  return [...out]
}

export function encodeCamera(c: MapCamera): CameraRow {
  const limit = c.maxSpeedKph === undefined ? 0 : c.mph ? -Math.round(c.maxSpeedKph / KPH_PER_MPH) : c.maxSpeedKph
  const round = (h: number) => Math.round(h) % 360
  const row: CameraRow = [Math.round(c.lat * 1e5), Math.round(c.lon * 1e5), TILE_KINDS.indexOf(c.kind as (typeof TILE_KINDS)[number]), limit, c.headings.length > 1 ? c.headings.map(round) : c.headings.length ? round(c.headings[0]) : -1]
  const source = TILE_SOURCES.indexOf(c.source)
  if (c.name || source > 0) row.push(c.name ?? '')
  if (source > 0) row.push(source)
  if (source > 0 && c.approx) row.push(1)
  return row
}

const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

/** A file's cameras; a row that isn't one is left out. */
export function decodeCameras(json: unknown): MapCamera[] {
  const rows = (json as { cameras?: unknown } | null)?.cameras
  if (!Array.isArray(rows)) return []
  return rows.flatMap((r: unknown) => {
    if (!Array.isArray(r)) return []
    const [lat, lon, k, limit, heading, name, source, approx] = r as unknown[]
    const kind = whole(k) ? TILE_KINDS[k] : undefined
    if (!kind || !whole(lat) || !whole(lon) || Math.abs(lat) > 90e5 || Math.abs(lon) > 180e5) return []
    return [{
      id: `${lat},${lon},${k},${heading}`, lat: lat / 1e5, lon: lon / 1e5, kind,
      headings: (Array.isArray(heading) ? heading : [heading]).filter((h): h is number => whole(h) && h >= 0),
      ...(whole(limit) && limit !== 0 ? { maxSpeedKph: limit < 0 ? Math.round(-limit * KPH_PER_MPH) : limit, mph: limit < 0 } : {}),
      ...(typeof name === 'string' && name ? { name } : {}),
      source: (whole(source) && TILE_SOURCES[source]) || 'OpenStreetMap',
      ...(approx === 1 ? { approx: true } : {}),
    }]
  })
}

/** What the sign says: "25 mph", "50 km/h". */
export function limitLabel(c: { maxSpeedKph?: number; mph?: boolean }): string | undefined {
  if (c.maxSpeedKph === undefined) return undefined
  return c.mph ? `${Math.round(c.maxSpeedKph / KPH_PER_MPH)} mph` : `${c.maxSpeedKph} km/h`
}

const WINDS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
/** "Faces northeast", "Faces north and west". */
export function facing(...headings: number[]): string {
  const ways = [...new Set(headings.map((h) => WINDS[Math.round((((h % 360) + 360) % 360) / 45) % 8]))]
  return `Faces ${ways.length > 1 ? `${ways.slice(0, -1).join(', ')} and ${ways[ways.length - 1]}` : ways[0]}`
}

const BASE = '/cameras'
let index: Promise<CameraIndex | null> | null = null
const files = new Map<string, Promise<MapCamera[] | null>>()
const RETRY_MS = 30_000

async function getJSON(path: string): Promise<unknown> {
  const res = await fetch(`${BASE}/${path}`, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}
/** Kept for the page; one that failed is asked for again after half a minute. */
function keep<T>(load: () => Promise<T>, forget: () => void): Promise<T | null> {
  return load().catch(() => { setTimeout(forget, RETRY_MS); return null })
}

export function cameraIndex(): Promise<CameraIndex | null> {
  index ??= keep(async () => {
    const json = (await getJSON('index.json')) as CameraIndex
    if (!json || typeof json.tiles !== 'object' || !json.tiles) throw new Error('not an index')
    return json
  }, () => { index = null })
  return index
}

/** Every camera in the files a view needs, or null when one of them could not be had. */
export async function camerasIn(b: { south: number; west: number; north: number; east: number }): Promise<MapCamera[] | null> {
  const own = await cameraIndex()
  if (!own) return null
  const lists = await Promise.all(tilesIn(b).filter((k) => Object.hasOwn(own.tiles, k)).map((k) => {
    let file = files.get(k)
    if (!file) files.set(k, file = keep(async () => decodeCameras(await getJSON(`${k}.json`)), () => files.delete(k)))
    return file
  }))
  return lists.includes(null) ? null : (lists as MapCamera[][]).flat()
}
