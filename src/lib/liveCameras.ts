// Live traffic cameras on the map: which to load, which few to show, and whether a picture is one.
import { LIVE_FEEDS, feedOf, type FeedId, type FileFeed } from './liveFeeds'
import { loadNYCCameras, nearNYC, type RoadCamera, type SampleIndex } from './roadCameras'

export interface LiveCamera extends RoadCamera {
  feed: FeedId
  /** What its picture's address is made from. */
  key?: string
  /** "Looking west". */
  view?: string
}
export interface Box { south: number; west: number; north: number; east: number }

/** lat and lon in 1e-5 degrees, the picture's key, a name, and the way it looks where the list says. */
export type LiveRow = [lat: number, lon: number, key: string, name: string, view?: string]
export interface LiveIndex { feeds: Partial<Record<FileFeed, { count: number; box: [south: number, west: number, north: number, east: number]; asOf: string }>> }

/** Counts while a region fills the screen, pictures once a city does, and a dot for each camera once its streets do:
 *  midtown Manhattan alone has hundreds. */
export const LIVE_ZOOM = { counts: 6, pictures: 12, each: 13 }
/** Pictures in the strip, and so marks on the map that are more than a dot. */
export const MAX_SHOWN = 12
/** Along a drive they are listed in the order you meet them. */
export const MAX_ALONG = 100

const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

/** A file's cameras; a row that isn't one is left out. */
export function decodeLive(feed: FileFeed, json: unknown): LiveCamera[] {
  const rows = (json as { cameras?: unknown } | null)?.cameras
  if (!Array.isArray(rows)) return []
  const { key: shape, picture } = LIVE_FEEDS[feed]
  return rows.flatMap((r: unknown) => {
    if (!Array.isArray(r)) return []
    const [lat, lon, key, name, view] = r as unknown[]
    if (!whole(lat) || !whole(lon) || Math.abs(lat) > 90e5 || Math.abs(lon) > 180e5 || typeof key !== 'string' || !shape.test(key)) return []
    return [{
      id: `${feed}-${key}`, feed, key, lat: lat / 1e5, lon: lon / 1e5, kind: 'trafficCamera' as const, headings: [], imageUrl: picture(key),
      ...(typeof name === 'string' && name ? { name } : {}), ...(typeof view === 'string' && view ? { view } : {}),
    }]
  })
}

export const inBox = (c: { lat: number; lon: number }, b: Box) => c.lat >= b.south && c.lat <= b.north && c.lon >= b.west && c.lon <= b.east
/** The feeds with a camera a view could hold. */
export const feedsIn = (index: LiveIndex, b: Box): FileFeed[] => (Object.keys(index.feeds) as FileFeed[]).filter((id) => {
  const f = index.feeds[id]
  return !!f && id in LIVE_FEEDS && f.box[0] <= b.north && f.box[2] >= b.south && f.box[1] <= b.east && f.box[3] >= b.west
})

const METRES = 111_320
const distance = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.hypot((a.lat - b.lat) * METRES, (a.lon - b.lon) * METRES * Math.cos((a.lat * Math.PI) / 180))
/** Cameras this close are one pole looking several ways. */
const SITE_M = 25

/** The cameras on one pole, each looking its own way, the one asked about among them. */
export const viewsAt = (c: LiveCamera, all: LiveCamera[]): LiveCamera[] => all.filter((o) => o.id === c.id || (o.feed === c.feed && distance(c, o) <= SITE_M))

export interface Shown { camera: LiveCamera; /** How many ways the cameras there look. */ views: number }

function onePerSite(sorted: LiveCamera[], max: number): Shown[] {
  const out: Shown[] = []
  for (const c of sorted) {
    const site = out.find((s) => s.camera.feed === c.feed && distance(s.camera, c) <= SITE_M)
    if (site) site.views++
    else if (out.length < max) out.push({ camera: c, views: 1 })
  }
  return out
}
/** The few nearest the middle of what can be seen, one for each pole. */
export const nearest = (cameras: LiveCamera[], centre: { lat: number; lon: number }, seen: Box, max = MAX_SHOWN): Shown[] =>
  onePerSite(cameras.filter((c) => inBox(c, seen)).map((c) => [distance(centre, c), c] as const).sort((a, b) => a[0] - b[0]).map(([, c]) => c), max)
/** Those on a drive, already in the order it meets them. */
export const alongDrive = (ordered: LiveCamera[], max = MAX_ALONG): Shown[] => onePerSite(ordered, max)

/** The cameras within `metres` of a drive, in the order it meets them. */
export function liveOnSamples(index: SampleIndex, cameras: LiveCamera[], metres = 80): LiveCamera[] {
  return cameras.flatMap((c) => {
    const near = index.near(c, metres)
    return near.length ? [{ c, along: Math.min(...near.map((s) => s.along)) }] : []
  }).sort((a, b) => a.along - b.along).map(({ c }) => c)
}
export function boxOf(line: GeoJSON.Position[]): Box {
  const b = { south: 90, west: 180, north: -90, east: -180 }
  for (const [lon, lat] of line) { b.south = Math.min(b.south, lat); b.north = Math.max(b.north, lat); b.west = Math.min(b.west, lon); b.east = Math.max(b.east, lon) }
  return b
}

/** Whether a picture's pixels (RGBA, shrunk) are an agency's "no picture" notice: a flat card, most of it one
 *  exact colour give or take a JPEG's rounding. The shares are from some 500 pictures: a street at night, or one
 *  behind Hong Kong's grey privacy mask, is up to 0.72 one colour, cards from 0.86, and white ones with more writing less. */
export function isNotice(rgba: ArrayLike<number>): boolean {
  const pixels = rgba.length / 4
  if (!pixels) return false
  const counts = new Map<number, number>()
  let most = 0, flat = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const colour = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2], n = (counts.get(colour) ?? 0) + 1
    counts.set(colour, n)
    if (n > most) { most = n; flat = colour }
  }
  const [r, g, b] = [flat >> 16, (flat >> 8) & 255, flat & 255]
  let same = 0
  for (let i = 0; i < rgba.length; i += 4) if (Math.abs(rgba[i] - r) <= 2 && Math.abs(rgba[i + 1] - g) <= 2 && Math.abs(rgba[i + 2] - b) <= 2) same++
  const brightest = Math.max(r, g, b)
  return same / pixels > (brightest <= 12 ? 0.9 : brightest >= 240 ? 0.55 : 0.8)
}

// ---------- fetching

const BASE = '/live-cameras'
const RETRY_MS = 30_000
let index: Promise<LiveIndex | null> | null = null
const files = new Map<FileFeed, Promise<LiveCamera[] | null>>()

async function getJSON(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}
/** Kept for the page; one that failed is asked for again after half a minute. */
const keep = <T>(load: () => Promise<T>, forget: () => void): Promise<T | null> => load().catch(() => { setTimeout(forget, RETRY_MS); return null })

function liveIndex() {
  index ??= keep(async () => {
    const json = (await getJSON(`${BASE}/index.json`)) as LiveIndex
    if (!json || typeof json.feeds !== 'object' || !json.feeds) throw new Error('not an index')
    return json
  }, () => { index = null })
  return index
}

/** Every live camera of the agencies a view reaches. `missing` when one of their lists could not be had. */
export async function liveCamerasFor(b: Box): Promise<{ cameras: LiveCamera[]; missing: boolean }> {
  const own = await liveIndex()
  const lists = await Promise.all((own ? feedsIn(own, b) : []).map((id) => {
    let file = files.get(id)
    if (!file) files.set(id, file = keep(async () => decodeLive(id, await getJSON(`${BASE}/${id}.json`)), () => files.delete(id)))
    return file
  }))
  const nyc = b.south <= 41 && b.north >= 40.4 && b.west <= -73.6 && b.east >= -74.35 ? await loadNYCCameras() : null
  return {
    cameras: [...lists.flatMap((l) => l ?? []), ...(nyc ?? []).filter((c) => nearNYC(c.lat, c.lon)).map((c) => ({ ...c, feed: 'nyc' as const }))],
    missing: !own || lists.includes(null) || nyc?.length === 0,
  }
}

// ---------- pictures

/** Singapore's pictures have a new address each time; its API says which is whose. One answer serves every camera for a while. */
let singapore: { at: number; urls: Promise<Map<string, string>> } | null = null
async function singaporePicture(key: string, now: number): Promise<string> {
  if (!singapore || now - singapore.at > 20_000) {
    singapore = { at: now, urls: getJSON(LIVE_FEEDS.singapore.picture()).then(parseSingaporePictures) }
    singapore.urls.catch(() => { singapore = null })
  }
  const url = (await singapore.urls).get(key)
  if (!url) throw new Error('no picture')
  return url
}
export function parseSingaporePictures(json: unknown): Map<string, string> {
  const cameras = (json as { items?: { cameras?: unknown }[] } | null)?.items?.[0]?.cameras
  return new Map((Array.isArray(cameras) ? cameras : []).flatMap((c: { camera_id?: unknown; image?: unknown }) =>
    typeof c?.camera_id === 'string' && typeof c.image === 'string' && c.image.startsWith('https://images.data.gov.sg/') ? [[c.camera_id, c.image] as const] : []))
}

/** The picture's address for this beat: a new `t` each time, so no cache hands back the old frame. */
export function frameURL(base: string, stamp: number): string {
  const u = new URL(base)
  u.searchParams.set('t', String(stamp))
  return u.toString()
}

/** What `crossOrigin` its picture needs, the same wherever it is shown: the browser then loads it once. */
export const crossOriginOf = (c: LiveCamera) => (feedOf(c.feed).readable ? ('anonymous' as const) : undefined)

interface Frame { src: string | null; failed: boolean; at: number }
/** What each camera last gave, and when. The image itself is kept too, so the browser needn't fetch it to show it again. */
const frames = new Map<string, Frame & { img?: HTMLImageElement }>()
const MAX_FRAMES = 60
export const lastFrame = (id: string): Frame | undefined => frames.get(id)
export function keepFrame(id: string, src: string | null, at: number, img?: HTMLImageElement) {
  const had = frames.get(id)
  frames.delete(id)
  frames.set(id, src ? { src, failed: false, at, img } : { src: had?.src ?? null, img: had?.img, failed: true, at })
  if (frames.size > MAX_FRAMES) frames.delete(frames.keys().next().value!)
}

/** Loads a camera's picture now and gives its address, or fails: no answer, or a card saying there is none. */
export async function loadFrame(c: LiveCamera, stamp = Date.now()): Promise<string> {
  try {
    const { src, img } = await fetchFrame(c, stamp)
    keepFrame(c.id, src, Date.now(), img)
    return src
  } catch (e) { keepFrame(c.id, null, Date.now()); throw e }
}
async function fetchFrame(c: LiveCamera, stamp: number): Promise<{ src: string; img: HTMLImageElement }> {
  const src = c.feed === 'singapore' ? await singaporePicture(c.key!, stamp) : frameURL(c.imageUrl!, stamp)
  const readable = crossOriginOf(c)
  const img = new Image()
  if (readable) img.crossOrigin = readable
  await new Promise<void>((done, fail) => {
    const late = setTimeout(() => { img.src = ''; fail(new Error('too slow')) }, 20_000)
    img.onload = () => { clearTimeout(late); done() }
    img.onerror = () => { clearTimeout(late); fail(new Error('no answer')) }
    img.src = src
  })
  if (readable && showsNotice(img)) throw new Error('no picture')
  return { src, img }
}
function showsNotice(img: HTMLImageElement): boolean {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 24
    const g = canvas.getContext('2d', { willReadFrequently: true })!
    g.imageSmoothingEnabled = false
    g.drawImage(img, 0, 0, 32, 24)
    return isNotice(g.getImageData(0, 0, 32, 24).data)
  } catch { return false /* its server stopped letting pages read it: show what came */ }
}
