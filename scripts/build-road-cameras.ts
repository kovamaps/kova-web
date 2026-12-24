// Builds public/cameras/: the world's speed, red-light and other enforcement cameras, in files of 5
// degrees. Needs a folder of answers that scripts/fetch-map-data.mjs fetches (docs/CAMERAS.md):
//
//   npx vite-node scripts/build-road-cameras.ts <folder>
//
//   cam*.json      Overpass: highway=speed_camera and type=enforcement, one file per part of the world
//   countries.json Natural Earth 1:10m countries (public domain), to leave out those that forbid this
//   chicago-speed.json, chicago-red.json, dc.json, edmonton.json, toronto.json, calgary.json,
//   canberra.json   the cities' own lists
//   nyc-speed.json, nyc-red.json, nyc-streets.json   New York's camera tickets by corner, and its streets
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mergeCameras, osmMapCameras, parseCalgary, parseCanberra, parseChicago, parseDC, parseEdmonton, parseNYC, parseToronto, withoutBanned, type Countries, type NYCPlace } from '../src/lib/cameraBuild'
import { decodeCameras, encodeCamera, tileKey, type CameraIndex, type CameraRow, type MapCamera } from '../src/lib/cameraTiles'

/** How many parts the fetcher asks for the world in. */
const WORLD_PARTS = 20
const source = process.argv[2] && resolve(process.argv[2])
if (!source) { console.error('Usage: npx vite-node scripts/build-road-cameras.ts <folder of answers>'); process.exit(1) }
const out = join(fileURLToPath(new URL('..', import.meta.url)), 'public/cameras')
const has = (name: string) => existsSync(join(source, name))
const read = (name: string) => JSON.parse(readFileSync(join(source, name), 'utf8'))
/** What is published now, for a source that could not be had this time. */
const before: MapCamera[] = existsSync(out) ? readdirSync(out).filter((f) => f !== 'index.json').flatMap((f) => decodeCameras(JSON.parse(readFileSync(join(out, f), 'utf8')))) : []
const published: CameraIndex | null = existsSync(join(out, 'index.json')) ? JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')) : null
/** The day each city's list was read, which its cards give: the day its answer was saved, or, kept, as before. */
const asOf: NonNullable<CameraIndex['asOf']> = {}
const kept = (from: MapCamera['source']) => {
  console.log(`${from}: not fetched, kept as published`)
  if (published?.asOf?.[from]) asOf[from] = published.asOf[from]
  return before.filter((c) => c.source === from)
}
/** The oldest of its files, by the calendar here. */
const fresh = (from: MapCamera['source'], files: string[], cameras: MapCamera[]) => {
  const day = new Date(Math.min(...files.map((f) => statSync(join(source, f)).mtimeMs)))
  asOf[from] = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
  return cameras
}

const answers = readdirSync(source).filter((f) => /^cam\d+\.json$/.test(f)).map(read)
for (const a of answers) if (a.remark) throw new Error(`a partial answer: ${a.remark}`)
// Part of the world isn't the world: all of it, or what there was.
const whole = answers.length >= WORLD_PARTS
if (!whole && !before.length) throw new Error(`${answers.length} of ${WORLD_PARTS} cam*.json, and nothing published to keep`)
const osmBase: string = whole ? answers.map((a) => a.osm3s.timestamp_osm_base as string).sort()[0] : published!.osmBase
const osm = whole ? osmMapCameras(answers.flatMap((a) => a.elements)) : kept('OpenStreetMap')
const nyc = () => {
  const streets = read('nyc-streets.json'), review: string[] = []
  const places = JSON.parse(readFileSync(new URL('./nyc-places.json', import.meta.url), 'utf8')) as NYCPlace[]
  const found = ([['nyc-speed.json', 'fixedRadar'], ['nyc-red.json', 'redLight']] as const).flatMap(([file, kind]) => {
    const { cameras, unplaced, read: alike } = parseNYC(read(file), streets, kind, places)
    console.log(`New York ${kind}: ${cameras.length} corners, ${unplaced.length} not found, ${alike.length} read by likeness`)
    review.push(`${file.replace('.json', '')}: read by likeness`, ...alike.sort(), '', `${file.replace('.json', '')}: not found`, ...unplaced.sort(), '')
    return cameras
  })
  // To look over, and to see in a diff what a rebuild changed: which streets each was taken for, and what is left.
  writeFileSync(fileURLToPath(new URL('./nyc-corners.txt', import.meta.url)), review.join('\n'))
  return found
}
const cities = [
  ...(has('chicago-speed.json') && has('chicago-red.json') ? fresh('City of Chicago', ['chicago-speed.json', 'chicago-red.json'], [...parseChicago(read('chicago-speed.json'), 'fixedRadar'), ...parseChicago(read('chicago-red.json'), 'redLight')]) : kept('City of Chicago')),
  ...(has('dc.json') ? fresh('DC Open Data', ['dc.json'], parseDC(read('dc.json'))) : kept('DC Open Data')),
  ...(has('edmonton.json') ? fresh('City of Edmonton', ['edmonton.json'], parseEdmonton(read('edmonton.json'))) : kept('City of Edmonton')),
  ...(has('toronto.json') ? fresh('City of Toronto', ['toronto.json'], parseToronto(read('toronto.json'))) : kept('City of Toronto')),
  ...(has('calgary.json') ? fresh('City of Calgary', ['calgary.json'], parseCalgary(read('calgary.json'))) : kept('City of Calgary')),
  ...(has('canberra.json') ? fresh('ACT Government', ['canberra.json'], parseCanberra(read('canberra.json'))) : kept('ACT Government')),
]
const corners = has('nyc-speed.json') && has('nyc-red.json') && has('nyc-streets.json') ? fresh('NYC Open Data', ['nyc-speed.json', 'nyc-red.json'], nyc()) : kept('NYC Open Data')
const all = withoutBanned(mergeCameras(cities, osm, corners, !whole), read('countries.json') as Countries)

const tiles = new Map<string, CameraRow[]>()
for (const c of all) {
  const key = tileKey(c.lat, c.lon)
  tiles.set(key, [...(tiles.get(key) ?? []), encodeCamera(c)])
}
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const index: CameraIndex = { osmBase, asOf, tiles: {} }
for (const [key, rows] of [...tiles].sort(([a], [b]) => (a < b ? -1 : 1))) {
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[4] - b[4])
  index.tiles[key] = rows.length
  writeFileSync(join(out, `${key}.json`), JSON.stringify({ cameras: rows }) + '\n')
}
writeFileSync(join(out, 'index.json'), JSON.stringify(index) + '\n')
console.log(`${osm.length} in OpenStreetMap, ${cities.length + corners.length} from cities, ${all.length} kept in ${tiles.size} files, as of ${osmBase}`)
