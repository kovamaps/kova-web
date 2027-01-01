// Reads each agency's own list of traffic cameras into rows for public/live-cameras/. Used only by
// scripts/build-live-cameras.ts; the app reads the rows with liveCameras.ts.
import { LIVE_FEEDS, type FileFeed } from './liveFeeds'
import type { LiveIndex, LiveRow } from './liveCameras'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])
const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN)

const SMALL = new Set(['and', 'at', 'of', 'the', 'near'])
const KEEP = /^(?:[NSEW]|[NSEW][EW]|[NSEW]B|US|SR|SH|IH|FM|RM|RR|HWY \d+|II|III|IV|HOV|JCT|UT)$/
/** "BEN WHITE BLVD SVRD" → "Ben White Blvd Svrd"; a name already in mixed case stays. A note in brackets is judged by itself. */
export function titled(name: string): string {
  const notes = /(\([^)]*\))/
  if (/[a-z]/.test(name.replace(new RegExp(notes, 'g'), ''))) return name
  return name.split(notes).map((part) => (/[a-z]/.test(part) ? part : capitals(part))).join('')
}
function capitals(name: string): string {
  return name.toLowerCase().replace(/[a-z0-9][a-z0-9'’]*/g, (w, at: number) => {
    const up = w.toUpperCase()
    return KEEP.test(up) || /^[A-Z]{1,2}\d/.test(up) ? up : at && SMALL.has(w) ? w : w[0].toUpperCase() + w.slice(1)
  })
}
const tidy = (name: string) => name.replace(/_/g, ' ').replace(/\s+/g, ' ').replace(/\s+([:,)])/g, '$1').replace(/\(\s+/g, '(').trim()
const WAYS: Record<string, string> = { N: 'north', S: 'south', E: 'east', W: 'west', NE: 'northeast', NW: 'northwest', SE: 'southeast', SW: 'southwest' }
const looking = (way: unknown) => { const w = WAYS[text(way).trim().toUpperCase()]; return w ? `Looking ${w}` : undefined }

function row(feed: FileFeed, lat: number, lon: number, key: string, name: string, view?: string): LiveRow[] {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (Math.abs(lat) < 0.5 && Math.abs(lon) < 0.5) || !LIVE_FEEDS[feed].key.test(key)) return []
  const r: LiveRow = [Math.round(lat * 1e5), Math.round(lon * 1e5), key, tidy(name)]
  if (view) r.push(view)
  return [r]
}
const last = (url: string) => /([^/]+?)(?:\.jpe?g)?$/i.exec(url)?.[1] ?? ''

/** One district's file. Camera numbers, "(507)" and "TVB44 --", mean nothing to a driver. */
export const parseCaltrans = (json: unknown): LiveRow[] => list(obj(json).data).flatMap((d) => {
  const c = obj(d.cctv), at = obj(c.location), url = text(obj(obj(c.imageData).static).currentImageURL)
  const m = /^https:\/\/cwwp2\.dot\.ca\.gov\/data\/d(\d+)\/cctv\/image\/([\w-]+)\/\2\.jpg$/.exec(url)
  if (!m || text(c.inService) !== 'true') return []
  const name = text(at.locationName).replace(/_/g, ' ').replace(/^[A-Z]{3}-(\d+)-\s*/, 'Route $1: ').replace(/^[A-Z]*\d+[A-Z]?\s*--\s*/, '').replace(/^\s*\(C\s*\d+\s*\)\s*|^\s*:\s*/, '').replace(/^DN-/, 'US-').replace(/\(C\s*\d+\s*\)\s*/, '').replace(/\(\d+\)\s*/, '').replace(/\s+:/, ':')
  const colon = name.indexOf(': ') + 1
  return row('caltrans', num(at.latitude), num(at.longitude), `${m[1]}/${m[2]}`, name.slice(0, colon) + titled(name.slice(colon)).replace(/^ at\b/i, ' at').replace(/\b([NSEW])(?:\/O|of)\b/g, (_, w: string) => `${WAYS[w]} of`).replace(/\bJ([NSEW])O\b/gi, (_, w: string) => `just ${WAYS[w.toUpperCase()]} of`))
})

export const parseAustin = (json: unknown): LiveRow[] => list(json).flatMap((c) => {
  if (c.camera_status !== 'TURNED_ON' || !text(c.screenshot_address).startsWith('https://cctv.austinmobility.io/image/')) return []
  const [lon, lat] = (obj(c.location).coordinates as unknown[] | undefined) ?? []
  return row('austin', num(lat), num(lon), last(text(c.screenshot_address)), titled(text(c.location_name).trim().replace(/^(\d+) BLK\b/, '$1 BLOCK OF')).replace(' / ', ' & '))
})

/** Roads only: not rest areas, where people stop, nor weather stations. */
export const parseIowa = (json: unknown): LiveRow[] => list(obj(json).features).map((f) => obj(f.attributes)).flatMap((c) => {
  const m = /^https:\/\/atmsqf\.iowadot\.gov\/snapshots\/public\/([A-Za-z]+\/[\w-]+\.jpe?g)$/i.exec(text(c.ImageURL))
  if (!m || c.Type !== 'Iowa DOT') return []
  const name = text(c.Desc_).replace(/^[0-9A-Z]{2,3} - /, '').replace(/\((?:IWZ)[^)]*\)/, '').replace(/-Q$/, '').replace('@ MM', 'at mile')
  return row('iowa', num(c.latitude), num(c.longitude), m[1], name)
})

export const parseKentucky = (json: unknown): LiveRow[] => list(obj(json).features).map((f) => obj(f.attributes)).flatMap((c) =>
  c.status === 'Online' && /^https?:\/\/www\.trimarc\.org\/images\/milestone\//.test(text(c.snapshot)) ? row('kentucky', num(c.latitude), num(c.longitude), last(text(c.snapshot)), text(c.description)) : [])

export const parseToronto = (json: unknown): LiveRow[] => list(obj(json).features).flatMap((f) => {
  const c = obj(f.properties), at = obj(f.geometry).coordinates as unknown[] | undefined
  const [lon, lat] = (Array.isArray(at?.[0]) ? at[0] : at ?? []) as unknown[]
  return row('toronto', num(lat), num(lon), text(c.REC_ID), [c.MAINROAD, c.CROSSROAD].map((s) => titled(text(s).trim())).filter(Boolean).join(' & '))
})

export const parseYork = (json: unknown): LiveRow[] => list(obj(json).features).flatMap((f) => {
  const c = obj(f.attributes), at = obj(f.geometry)
  return row('york', num(at.y), num(at.x), /\/loc(\d+)\.jpg$/.exec(text(c.photo))?.[1] ?? '', text(c.cameralocation))
})

export const parseCalgary = (json: unknown): LiveRow[] => list(json).flatMap((c) => {
  const [lon, lat] = (obj(c.point).coordinates as unknown[] | undefined) ?? []
  return row('calgary', num(lat), num(lon), /^https?:\/\/trafficcam\.calgary\.ca\/loc(\d+)\.jpg$/.exec(text(obj(c.camera_url).url))?.[1] ?? '', text(c.camera_location).replace(/ \/ /g, ' & '))
})

/** Not the ones a contractor provides: the province can't license those. */
export const parseBC = (csv: string): LiveRow[] => {
  const [head, ...rows] = parseCSV(csv)
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? '']))).flatMap((c) =>
    /provided by|courtesy/i.test(c.credit) ? [] : row('bc', num(c.latitude), num(c.longitude), c.id, c.caption.replace(/, looking [^,]*$/, '').replace(/\.$/, ''), looking(c.orientation)))
}

export const parseLondon = (json: unknown): LiveRow[] => list(json).flatMap((c) => {
  const said = new Map(list(c.additionalProperties).map((p) => [text(p.key), text(p.value)]))
  return said.get('available') === 'true' ? row('london', num(c.lat), num(c.lon), /\/jamcams\.tfl\.gov\.uk\/([\d.]+)\.jpg$/.exec(said.get('imageUrl') ?? '')?.[1] ?? '', titled(text(c.commonName))) : []
})

export const parseHongKong = (xml: string): LiveRow[] => [...xml.matchAll(/<image>([\s\S]*?)<\/image>/g)].flatMap(([, one]) => {
  const get = (tag: string) => (new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(one)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&apos;|&#39;/g, "'")
  const key = /^https:\/\/tdcctv\.data\.one\.gov\.hk\/([A-Z0-9]+)\.JPG$/.exec(get('url'))?.[1] ?? ''
  const name = get('description').replace(/\s*\[[^\]]*\]\s*$/, ''), way = / - (\w+bound)(?: \(\d+\))?$/.exec(name)
  return row('hongkong', num(get('latitude')), num(get('longitude')), key, way ? name.slice(0, way.index) : name, way?.[1])
})

export const parseSingapore = (json: unknown): LiveRow[] => list(obj(list(obj(json).items)[0]).cameras).flatMap((c) =>
  row('singapore', num(obj(c.location).latitude), num(obj(c.location).longitude), text(c.camera_id), `Camera ${text(c.camera_id)}`))

const ROADS: Record<string, string> = { vt: 'Main road', kt: 'Main road', st: 'Regional road', yt: 'Road', mt: 'Road' }
/** "vt4_Oulu_Linnanmaa" → "Main road 4, Oulu Linnanmaa". Each station's first picture that is being taken. */
export const parseFinland = (json: unknown): LiveRow[] => list(obj(json).features).flatMap((f) => {
  const c = obj(f.properties), [lon, lat] = (obj(f.geometry).coordinates as unknown[] | undefined) ?? []
  const preset = list(c.presets).find((p) => p.inCollection === true)
  if (c.collectionStatus !== 'GATHERING' || !preset) return []
  const m = /^(vt|kt|st|yt|mt)(\d+)_(.+)$/.exec(text(c.name))
  return row('finland', num(lat), num(lon), text(preset.id), m ? `${ROADS[m[1]]} ${m[2]}, ${m[3]}` : text(c.name))
})

/** Quoted fields, doubled quotes and line breaks inside them. */
export function parseCSV(csv: string): string[][] {
  const rows: string[][] = [[]]
  let field = '', quoted = false
  const s = csv.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quoted) { if (ch !== '"') field += ch; else if (s[i + 1] === '"') { field += '"'; i++ } else quoted = false }
    else if (ch === '"') quoted = true
    else if (ch === ',') { rows[rows.length - 1].push(field); field = '' }
    else if (ch === '\n') { rows[rows.length - 1].push(field); field = ''; rows.push([]) }
    else if (ch !== '\r') field += ch
  }
  rows[rows.length - 1].push(field)
  return rows.filter((r) => r.length > 1)
}

/** Each picture once, in an order a rebuild keeps. */
export const ordered = (rows: LiveRow[]): LiveRow[] => [...new Map(rows.map((r) => [r[2], r])).values()].sort((a, b) => (a[2] < b[2] ? -1 : 1))

export const summary = (rows: LiveRow[], asOf: string): NonNullable<LiveIndex['feeds'][FileFeed]> => ({
  count: rows.length, asOf,
  box: [Math.min(...rows.map((r) => r[0])), Math.min(...rows.map((r) => r[1])), Math.max(...rows.map((r) => r[0])), Math.max(...rows.map((r) => r[1]))].map((v) => v / 1e5) as [number, number, number, number],
})

/** What a probe of one picture found: not a picture, too old, or how its image data begins. */
export type Probe = { bad: string } | { start: string }
/** A JPEG's first 2 kB of image data: past a caption strip along the top, which an agency's pictures can share,
 *  and short of the time at the foot. Two roads never look alike that far, and "temporarily unavailable" cards do. */
export function imageStart(bytes: Uint8Array, length = 2000): string | null {
  for (let i = 2; i + 4 < bytes.length;) {
    if (bytes[i] !== 0xff) return null
    const size = (bytes[i + 2] << 8) | bytes[i + 3]
    if (bytes[i + 1] === 0xda) {
      const from = i + 2 + size
      return bytes.length < from + length ? null : Array.from(bytes.subarray(from, from + length), (b) => b.toString(16).padStart(2, '0')).join('')
    }
    i += 2 + size
  }
  return null
}
/** The cameras with a picture of their own: not a dead address, a picture days old, or a card others show too. */
export function withPictures(rows: LiveRow[], probes: Map<string, Probe>): { live: LiveRow[]; dropped: Record<string, number> } {
  const times = new Map<string, number>()
  for (const p of probes.values()) if ('start' in p) times.set(p.start, (times.get(p.start) ?? 0) + 1)
  const dropped: Record<string, number> = {}
  const live = rows.filter((r) => {
    const p = probes.get(r[2])
    const why = !p ? 'not asked' : 'bad' in p ? p.bad : times.get(p.start)! >= 3 ? 'no-picture card' : null
    if (why) dropped[why] = (dropped[why] ?? 0) + 1
    return !why
  })
  return { live, dropped }
}
