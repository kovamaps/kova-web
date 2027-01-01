// Builds public/live-cameras/: where each agency's live traffic cameras stand, one file for each agency.
//
//   npm run data:live-cameras                    every agency
//   npm run data:live-cameras -- toronto london  only those
//
// Every list is public and needs no key. Each camera's picture is then asked for once, its first few
// kilobytes only, and a camera is left out when nothing answers, when its picture is over a day old, or when
// it shows the agency's "temporarily unavailable" card. An agency whose list can't be had keeps its file, and
// this ends with 2. docs/traffic-cameras.md has the terms.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LIVE_FEEDS, type FileFeed } from '../src/lib/liveFeeds'
import type { LiveIndex, LiveRow } from '../src/lib/liveCameras'
import * as read from '../src/lib/liveCameraBuild'

const out = join(fileURLToPath(new URL('..', import.meta.url)), 'public/live-cameras')
const AGENT = { 'User-Agent': 'Mozilla/5.0 (compatible; map-data-builder)' }
const DAY = 86_400_000
/** At once to one agency. Caltrans has ten times the others' cameras. */
const atOnce = (feed: FileFeed) => (feed === 'caltrans' ? 24 : 10)

async function get(url: string): Promise<Response> {
  for (let n = 0; ; n++) {
    try {
      const res = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(30_000) })
      if (res.ok) return res
      if (n === 2) throw new Error(`${res.status} ${url}`)
    } catch (e) { if (n === 2) throw e }
    await new Promise((r) => setTimeout(r, 1500 * (n + 1)))
  }
}
const json = async (url: string) => (await get(url)).json()
const arcgis = (layer: string) => async () => {
  const features: unknown[] = []
  for (;;) {
    const page = (await json(`${layer}/query?where=1%3D1&outFields=*&outSR=4326&f=json&resultRecordCount=1000&resultOffset=${features.length}`)) as { features?: unknown[]; exceededTransferLimit?: boolean }
    if (!Array.isArray(page.features)) throw new Error(`no features from ${layer}`)
    features.push(...page.features)
    if (!page.exceededTransferLimit || !page.features.length) return { features }
  }
}

/** Singapore's list names pictures it took a moment ago. Finland's says which are being taken, and allows a
 *  visitor about one request a second. */
const UNASKED: FileFeed[] = ['singapore', 'finland']

const SOURCES: Record<FileFeed, () => Promise<LiveRow[]>> = {
  caltrans: async () => (await Promise.all(Array.from({ length: 12 }, (_, i) => json(`https://cwwp2.dot.ca.gov/data/d${i + 1}/cctv/cctvStatusD${String(i + 1).padStart(2, '0')}.json`)))).flatMap(read.parseCaltrans),
  austin: async () => read.parseAustin(await json('https://data.austintexas.gov/resource/b4k4-adkb.json?$limit=5000')),
  iowa: async () => read.parseIowa(await arcgis('https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/Traffic_Cameras_View/FeatureServer/0')()),
  kentucky: async () => read.parseKentucky(await arcgis('https://services2.arcgis.com/CcI36Pduqd0OR4W9/arcgis/rest/services/trafficCamerasCur_Prd/FeatureServer/0')()),
  toronto: async () => read.parseToronto(await json('https://ckan0.cf.opendata.inter.prod-toronto.ca/dataset/a3309088-5fd4-4d34-8297-77c8301840ac/resource/4a568300-c7f8-496d-b150-dff6f5dc6d4f/download/traffic-camera-list-4326.geojson')),
  york: async () => read.parseYork(await arcgis('https://ww8.yorkmaps.ca/arcgis/rest/services/OpenData/Traffic/MapServer/0')()),
  calgary: async () => read.parseCalgary(await json('https://data.calgary.ca/resource/k7p9-kppz.json?$limit=5000')),
  bc: async () => read.parseBC(await (await get('https://catalogue.data.gov.bc.ca/dataset/6b39a910-6c77-476f-ac96-7b4f18849b1c/resource/a9d52d85-8402-4ce7-b2ac-a2779837c48a/download/webcams.csv')).text()),
  london: async () => read.parseLondon(await json('https://api.tfl.gov.uk/Place/Type/JamCam')),
  hongkong: async () => read.parseHongKong(await (await get('https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.xml')).text()),
  singapore: async () => read.parseSingapore(await json('https://api.data.gov.sg/v1/transport/traffic-images')),
  finland: async () => read.parseFinland(await json('https://tie.digitraffic.fi/api/weathercam/v1/stations')),
}

async function probeOnce(url: string): Promise<read.Probe> {
  const ask = () => fetch(url, { headers: { ...AGENT, Referer: 'https://app.kovamaps.com/' }, signal: AbortSignal.timeout(15_000) })
  let res = await ask()
  // Asked too fast: wait as it says, and go on.
  for (let n = 0; res.status === 429 && n < 4; n++) { await res.body?.cancel(); await new Promise((r) => setTimeout(r, Math.min(60, Number(res.headers.get('retry-after')) || 15) * 1000)); res = await ask() }
  const type = res.headers.get('content-type') ?? '', made = Date.parse(res.headers.get('last-modified') ?? '')
  const bad = !res.ok ? `HTTP ${res.status}` : !/^image\/|octet-stream/.test(type) ? 'not a picture' : Date.now() - made > DAY ? 'over a day old' : null
  if (bad || !res.body) { await res.body?.cancel(); return { bad: bad ?? 'nothing came' } }
  // Only as much as tells one picture from another. A large picture's caption strip takes more than 2 kB; no
  // agency's "unavailable" card is large.
  const length = Number(res.headers.get('content-length')) > 60_000 ? 8000 : 2000
  let bytes = new Uint8Array(0)
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (value) { const more = new Uint8Array(bytes.length + value.length); more.set(bytes); more.set(value, bytes.length); bytes = more }
    const start = bytes[0] === 0x89 ? (bytes.length > 400 ? Buffer.from(bytes.subarray(0, 400)).toString('hex') : null) : read.imageStart(bytes, length)
    if (start) { void reader.cancel().catch(() => {}); return { start } }
    // A picture that ends before that is a small one: all of it is compared.
    if (done) return bytes.length > 500 ? { start: Buffer.from(bytes.subarray(-400)).toString('hex') } : { bad: 'not a picture' }
  }
}
async function probe(feed: FileFeed, rows: LiveRow[]) {
  const found = new Map<string, read.Probe>(), queue = [...rows]
  await Promise.all(Array.from({ length: atOnce(feed) }, async () => {
    for (let r = queue.pop(); r; r = queue.pop()) {
      const url = LIVE_FEEDS[feed].picture(r[2])
      found.set(r[2], await probeOnce(url).catch(() => probeOnce(url)).catch(() => ({ bad: 'no answer' })))
    }
  }))
  return found
}

const asked = process.argv.slice(2)
const all = Object.keys(SOURCES) as FileFeed[]
for (const a of asked) if (!all.includes(a as FileFeed)) { console.error(`Unknown agency: ${a} (${all.join(', ')})`); process.exit(1) }
mkdirSync(out, { recursive: true })
let short = false
await Promise.all((asked.length ? (asked as FileFeed[]) : all).map(async (feed) => {
  try {
    const rows = read.ordered(await SOURCES[feed]())
    const { live, dropped } = UNASKED.includes(feed) ? { live: rows, dropped: {} } : read.withPictures(rows, await probe(feed, rows))
    if (live.length < 5 || live.length < rows.length / 5) throw new Error(`only ${live.length} of ${rows.length} have a picture (${JSON.stringify(dropped)})`)
    // An agency partly down looks like one that took cameras away: a person has to say which it is.
    const file = join(out, `${feed}.json`), had = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { cameras: unknown[] }).cameras.length : 0
    if (live.length < had * 0.7 && !process.env.ACCEPT_FEWER) throw new Error(`only ${live.length} where ${had} are published. If that is right, run it again with ACCEPT_FEWER=1`)
    writeFileSync(file, `{"asOf":"${new Date().toISOString().slice(0, 10)}","cameras":[\n${live.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`)
    console.log(`${feed}: ${live.length} of ${rows.length}`, dropped)
    if (process.env.LIST_DROPPED) { const kept = new Set(live.map((r) => r[2])); console.log(rows.filter((r) => !kept.has(r[2])).map((r) => LIVE_FEEDS[feed].picture(r[2])).join('\n')) }
  } catch (e) { short = true; console.warn(`${feed}: kept as published. ${(e as Error).message}`) }
}))
// The index says what the files hold, whichever run wrote each.
const index: LiveIndex = { feeds: Object.fromEntries(all.map((f) => [f, join(out, `${f}.json`)] as const).filter(([, file]) => existsSync(file)).map(([f, file]) => {
  const { asOf, cameras } = JSON.parse(readFileSync(file, 'utf8')) as { asOf: string; cameras: LiveRow[] }
  return [f, read.summary(cameras, asOf)]
})) }
writeFileSync(join(out, 'index.json'), JSON.stringify(index, null, 1) + '\n')
process.exit(short ? 2 : 0)
