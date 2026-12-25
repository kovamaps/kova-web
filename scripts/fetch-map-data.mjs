// Downloads what the build-*.ts scripts read, into one folder. Files already there are kept, so a run
// that a busy server cut short goes on where it stopped:
//
//   node scripts/fetch-map-data.mjs <folder> [cameras] [transit] [buses] [venues] [--only=houston,milan]
//
// `cameras --only=cities` asks the cities that publish a list and not the whole world.
//
// OpenStreetMap comes from the public Overpass servers (route members, enforcement relations) and from
// Postpass, Geofabrik's SQL service (shapes: bus routes, floor plans). Both are free and shared, so
// this asks for one thing at a time, waits between questions and backs off when told to.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2), folder = args.find((a) => !a.startsWith('-') && !PARTS().includes(a))
function PARTS() { return ['cameras', 'transit', 'buses', 'venues'] }
if (!folder) { console.error('Usage: node scripts/fetch-map-data.mjs <folder> [cameras] [transit] [buses] [venues] [--only=id,id]'); process.exit(1) }
const parts = PARTS().filter((p) => args.includes(p)), wanted = parts.length ? parts : PARTS()
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',')
const out = resolve(folder), here = (p) => fileURLToPath(new URL(p, import.meta.url))
mkdirSync(out, { recursive: true })

const UA = { 'User-Agent': 'osm-data-build/1.0' }
const OVERPASS = ['https://overpass.openstreetmap.fr/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']
const POSTPASS = 'https://postpass.geofabrik.de/api/interpreter'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failed = []

/** A file is written whole or not at all. */
function save(name, text) { writeFileSync(join(out, `${name}.part`), text); renameSync(join(out, `${name}.part`), join(out, name)) }

/** Where each city's camera list was read, on which day by the calendar here, and the SHA-256 of what came. In
 *  git, unlike the answers, so a date on a camera card can be checked; the build takes no answer but the one here. */
const LISTS = here('./camera-lists.json')
function record(name, url, text) {
  const d = new Date(), read = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const lists = { ...(existsSync(LISTS) ? JSON.parse(readFileSync(LISTS, 'utf8')) : {}), [name]: { url, read, sha256: createHash('sha256').update(text).digest('hex') } }
  writeFileSync(LISTS, JSON.stringify(Object.fromEntries(Object.entries(lists).sort(([x], [y]) => (x < y ? -1 : 1))), null, 2) + '\n')
}

/** `url`: a city's camera list, to be recorded. */
async function job(name, get, url) {
  if (existsSync(join(out, name))) return
  const started = Date.now()
  try {
    const text = await get()
    // The record first: cut short in between, the answer is asked for again.
    if (url) record(name, url, text)
    save(name, text)
    console.log('ok  ', name, `${Math.round(text.length / 1024)} KB`, `${Math.round((Date.now() - started) / 1000)} s`)
  } catch (e) {
    failed.push(name)
    console.log('FAIL', name, String(e.message ?? e).slice(0, 160))
  }
}

async function text(url, init = {}, ms = 180_000) {
  const res = await fetch(url, { ...init, headers: { ...UA, ...init.headers }, signal: AbortSignal.timeout(ms) })
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`)
  return res.text()
}
async function tries(n, wait, run) {
  for (let i = 1; ; i++) try { return await run(i) } catch (e) { if (i >= n) throw e; await sleep(wait * i) }
}

/** A mirror can stand still for months and answer all the same: kumi.systems did from June to
 *  December 2026. */
const STALE_DAYS = 14
/** The servers, the one that answered last first: one that is overloaded can take minutes to say so. */
let servers = OVERPASS
/** An answer with a `remark` ran out of time or memory: it is part of one. */
async function overpass(query, rounds = 3) {
  return tries(rounds, 20_000, async () => {
    let why
    for (const server of servers) try {
      const t = await text(server, { method: 'POST', body: new URLSearchParams({ data: query }) }, 150_000)
      const json = JSON.parse(t)
      if (json.remark) throw new Error(json.remark)
      if (!Array.isArray(json.elements)) throw new Error('no elements')
      const base = json.osm3s?.timestamp_osm_base
      if (!(Date.now() - Date.parse(base) < STALE_DAYS * 86_400_000)) throw new Error(`${new URL(server).host} is as old as ${base}`)
      servers = [server, ...OVERPASS.filter((x) => x !== server)]
      await sleep(3000)
      return t
    } catch (e) { why = e; await sleep(2000) }
    throw why
  })
}
async function postpass(sql, geojson = true) {
  return tries(3, 10_000, async () => {
    const t = await text(POSTPASS, { method: 'POST', body: new URLSearchParams({ 'options[geojson]': String(geojson), data: sql }) })
    const json = JSON.parse(t)
    if (!Array.isArray(geojson ? json.features : json.result)) throw new Error('not an answer')
    await sleep(1000)
    return t
  })
}

// ---------- cameras

/** South, west, north, east. The whole world at once times out. */
const WORLD = ['-90,-180,34,-90', '34,-180,90,-100', '34,-100,39,-60', '39,-100,42,-60', '42,-100,90,-30', '-90,-90,34,-20', '-90,-20,34,60', '-90,60,34,180', '34,-30,45,8', '45,-30,52,2', '52,-30,90,8', '45,2,52,8', '34,8,46,30', '46,8,52,20', '52,8,90,20', '46,20,90,32', '34,30,46,180', '46,32,60,60', '60,32,90,180', '46,60,60,180']
const soda = (host, id, query) => `https://${host}/resource/${id}.json?${new URLSearchParams(query)}`
/** Violation codes of New York's cameras: 36 is a speed camera, 7 a red-light one. The year's table
 *  changes every July; look for "Parking Violations Issued - Fiscal Year" at data.cityofnewyork.us. */
const NYC_VIOLATIONS = 'pvqr-7yc4'
const violations = (code) => soda('data.cityofnewyork.us', NYC_VIOLATIONS, { $select: 'street_name,intersecting_street,violation_county,count(*) as n,max(issue_date) as last', $where: `violation_code='${code}'`, $group: 'street_name,intersecting_street,violation_county', $limit: '50000' })
const list = (name, url) => job(name, () => tries(3, 5000, () => text(url)), url)
async function cameras() {
  // The cities first: without the world, the build keeps what it has of it.
  await Promise.all([
    list('chicago-speed.json', soda('data.cityofchicago.org', '4i42-qv3h', { $limit: '5000' })),
    list('chicago-red.json', soda('data.cityofchicago.org', 'thvf-6diy', { $limit: '5000' })),
    list('dc.json', 'https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Public_Safety_WebMercator/MapServer/43/query?where=1%3D1&outFields=*&f=geojson'),
    list('edmonton.json', soda('data.edmonton.ca', '7fnd-72gr', { $limit: '5000' })),
    list('toronto.json', 'https://ckan0.cf.opendata.inter.prod-toronto.ca/dataset/9fcff3e1-3737-43cf-b410-05acd615e27b/resource/7e4ac806-4e7a-49d3-81e1-7a14375c9025/download/red-light-cameras-data-4326.geojson'),
    list('calgary.json', soda('data.calgary.ca', 'dv2f-necx', { $limit: '5000' })),
    list('canberra.json', soda('www.data.act.gov.au', '426s-vdu4', { $limit: '5000' })),
    job('countries.json', () => text('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson')),
    list('nyc-speed.json', violations('36')),
    list('nyc-red.json', violations('7')),
    job('nyc-streets.json', () => tries(3, 5000, () => text(soda('data.cityofnewyork.us', 'inkn-q76z', { $select: 'full_street_name,boroughcode,posted_speed,trafdir,the_geom', $limit: '200000' }), {}, 300_000))),
  ])
  if (only?.includes('cities')) return
  for (const [i, box] of WORLD.entries()) await job(`cam${i + 1}.json`, () => overpass(`[out:json][timeout:120];node["highway"="speed_camera"](${box})->.n;rel["type"="enforcement"](${box})->.e;(.n;.e;node(r.e:"device"););out body qt;`))
}

// ---------- transit

const cities = JSON.parse(readFileSync(here('./transit-cities.json'), 'utf8')).filter((c) => !only || only.includes(c.id))
const RAIL = "('subway','light_rail','tram','monorail','ferry')"
const envelope = ([s, w, n, e]) => `ST_MakeEnvelope(${w},${s},${e},${n},4326)`

const WITH_STOPS = 'out body; node(r.r); out body qt; way(r.r)["public_transport"!="platform"]["railway"!="platform"]; out body geom qt;'
/** When Overpass can't answer for the whole box (Paris): Postpass says which routes there are, and
 *  Overpass is asked for them by number, some at a time. */
async function byRoute(box, size = 30) {
  const ids = [...new Set((await routesIn(box)).map((r) => Number(r.osm_id)))], all = new Map()
  let base = ''
  for (let i = 0; i < ids.length; i += size) {
    const part = JSON.parse(await overpass(`[out:json][timeout:60][bbox:${box}];relation(id:${ids.slice(i, i + size)})->.r; .r ${WITH_STOPS}`, 4))
    for (const e of part.elements) all.set(`${e.type}/${e.id}`, e)
    if (!base || part.osm3s.timestamp_osm_base < base) base = part.osm3s.timestamp_osm_base
  }
  if (!all.size) throw new Error('no routes')
  return JSON.stringify({ osm3s: { timestamp_osm_base: base }, elements: [...all.values()] })
}
const routesIn = async (box) => JSON.parse(await postpass(`SELECT osm_id FROM postpass_line WHERE osm_type='R' AND geom && ${envelope(box)} AND (tags->>'route' IN ${RAIL} OR (tags->>'route'='train' AND coalesce(tags->>'service','') !~ 'long_distance|high_speed|night|international|regional|tourism|car'))`, false)).result
/** With Overpass down: OpenStreetMap's own API gives each route with its stops. Only for a city with
 *  few of them, as that API asks. */
async function smallCity(box, max = 60) {
  const list = await routesIn(box)
  if (!list.length || list.length > max) throw new Error(`${list.length} routes, and Overpass is down`)
  const all = new Map()
  for (const { osm_id } of list) {
    for (const e of JSON.parse(await text(`https://api.openstreetmap.org/api/0.6/relation/${osm_id}/full.json`)).elements) all.set(`${e.type}/${e.id}`, e)
    await sleep(1000)
  }
  const own = new Set(list.map((r) => Number(r.osm_id))), els = [...all.values()]
  const at = new Map(els.filter((e) => e.type === 'node').map((e) => [e.id, { lat: e.lat, lon: e.lon }]))
  return JSON.stringify({
    osm3s: { timestamp_osm_base: new Date().toISOString().slice(0, 19) + 'Z' },
    elements: els.filter((e) => e.type !== 'relation' || own.has(e.id)).filter((e) => e.type !== 'node' || e.tags).map((e) => (e.type === 'way' ? { ...e, geometry: e.nodes.map((n) => at.get(n) ?? null) } : e)),
  })
}
async function transit() {
  if (!only || only.includes('newyork')) await job('mta-stations.json', () => text(soda('data.ny.gov', '39hk-dx4f', { $limit: '600' })))
  for (const { id, box } of cities) await job(`tr-${id}.json`, () => overpass(`[out:json][timeout:120][bbox:${box}];
relation["type"="route"]["route"~"^(subway|light_rail|tram|monorail|ferry)$"]->.a;
relation["type"="route"]["route"="train"]["service"!~"long_distance|high_speed|night|international|regional|tourism|car"]->.b;
(.a;.b;)->.r; .r ${WITH_STOPS}`, 2).catch(() => byRoute(box)).catch(() => smallCity(box)))
}

/** Every bus route's streets, uncut and unsimplified: routes that share a street share its points. */
async function buses() {
  for (const { id, box } of cities) await job(`bus-${id}.json`, () => postpass(`SELECT osm_id, tags->>'ref' AS ref, tags->>'network' AS network, tags->>'operator' AS operator, tags->>'name' AS name, tags->>'service' AS service, tags->>'by_night' AS by_night, tags->>'bus' AS bus, tags->>'state' AS state, ST_SnapToGrid(ST_ClipByBox2D(geom, ${envelope(box)}), 0.00001) AS geom FROM postpass_line WHERE osm_type='R' AND tags->>'route' IN ('bus','trolleybus') AND geom && ${envelope(box)}`))
}

// ---------- venues

async function venues() {
  // Places whose floor we know though nobody has tagged it.
  const floors = JSON.parse(readFileSync(here('./venue-floors.json'), 'utf8'))
  const list = readFileSync(here('./world-venues.txt'), 'utf8').trim().split('\n').map((l) => l.split('|')).filter(([id]) => !only || only.includes(id))
  for (const [id, , , lat, lon, radius] of list) await job(`venue-${id}.json`, () => {
    const nodes = (floors[id] ?? []).flatMap((f) => f.nodes)
    const dy = (radius * 1.2) / 111_320, dx = dy / Math.cos((lat * Math.PI) / 180), y = Number(lat), x = Number(lon)
    return postpass(`SELECT osm_type, osm_id, tags, ST_SnapToGrid(geom, 0.000001) AS geom FROM postpass_pointlinepolygon WHERE geom && ${envelope([y - dy, x - dx, y + dy, x + dx])} AND (tags ? 'indoor' OR (tags ? 'level' AND (tags ? 'shop' OR tags ? 'amenity' OR tags ? 'tourism' OR tags ? 'office' OR tags->>'highway' IN ('steps','elevator','corridor'))) OR tags->>'highway'='elevator' OR tags->>'railway' IN ('platform','subway_entrance','train_station_entrance') OR tags->>'public_transport'='platform' OR (tags->>'railway' IN ('rail','subway') AND osm_type='W') OR tags->>'building' IN ('train_station','transportation','stadium','arena') OR tags->>'leisure'='stadium' OR (tags->>'location'='underground' AND tags->>'man_made'='tunnel' AND tags ? 'level')${nodes.length ? ` OR (osm_type='N' AND osm_id IN (${nodes}))` : ''})`)
  })
}

const run = { cameras, transit, buses, venues }
for (const p of wanted) { console.log(`== ${p}`); await run[p]() }
if (failed.length) { console.error(`${failed.length} not fetched (run again to retry only these): ${failed.join(', ')}`); process.exit(2) }
