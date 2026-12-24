// Builds public/cameras/: the world's speed, red-light and other enforcement cameras, in files of 5
// degrees. Needs a folder of answers fetched beforehand (docs/CAMERAS.md has the queries and links):
//
//   npx vite-node scripts/build-road-cameras.ts <folder>
//
//   cam*.json      Overpass: highway=speed_camera and type=enforcement, one file per part of the world
//   countries.json Natural Earth 1:10m countries (public domain), to leave out those that forbid this
//   chicago-speed.json, chicago-red.json, dc.json, edmonton.json   the cities' own lists
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mergeCameras, osmMapCameras, parseChicago, parseDC, parseEdmonton, withoutBanned, type Countries } from '../src/lib/cameraBuild'
import { encodeCamera, tileKey, type CameraIndex, type CameraRow } from '../src/lib/cameraTiles'

const source = process.argv[2] && resolve(process.argv[2])
if (!source) { console.error('Usage: npx vite-node scripts/build-road-cameras.ts <folder of answers>'); process.exit(1) }
const read = (name: string) => JSON.parse(readFileSync(join(source, name), 'utf8'))

const answers = readdirSync(source).filter((f) => /^cam\d+\.json$/.test(f)).map(read)
if (!answers.length) throw new Error('no cam*.json')
for (const a of answers) if (a.remark) throw new Error(`a partial answer: ${a.remark}`)
const osmBase = answers.map((a) => a.osm3s.timestamp_osm_base as string).sort()[0]
const osm = osmMapCameras(answers.flatMap((a) => a.elements))
const cities = [...parseChicago(read('chicago-speed.json'), 'fixedRadar'), ...parseChicago(read('chicago-red.json'), 'redLight'), ...parseDC(read('dc.json')), ...parseEdmonton(read('edmonton.json'))]
const all = withoutBanned(mergeCameras(cities, osm), read('countries.json') as Countries)

const tiles = new Map<string, CameraRow[]>()
for (const c of all) {
  const key = tileKey(c.lat, c.lon)
  tiles.set(key, [...(tiles.get(key) ?? []), encodeCamera(c)])
}
const out = join(fileURLToPath(new URL('..', import.meta.url)), 'public/cameras')
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const index: CameraIndex = { osmBase, tiles: {} }
for (const [key, rows] of [...tiles].sort(([a], [b]) => (a < b ? -1 : 1))) {
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[4] - b[4])
  index.tiles[key] = rows.length
  writeFileSync(join(out, `${key}.json`), JSON.stringify({ cameras: rows }) + '\n')
}
writeFileSync(join(out, 'index.json'), JSON.stringify(index) + '\n')
console.log(`${osm.length} in OpenStreetMap, ${cities.length} from cities, ${all.length} kept in ${tiles.size} files, as of ${osmBase}`)
