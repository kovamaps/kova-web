import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { CITY_LISTS, SAME_CAMERA_M, dayRead, type CameraLists } from './cameraBuild'
import { distanceMeters } from './roadCameras'
import { describe, expect, it } from 'vitest'
import { cameraDate, TILE_DEG, decodeCameras, encodeCamera, facing, limitLabel, tileKey, tilesIn, type CameraIndex, type MapCamera } from './cameraTiles'

const camera = (over: Partial<MapCamera> = {}): MapCamera => ({ id: '', lat: 40.7128, lon: -74.006, kind: 'fixedRadar', headings: [], source: 'OpenStreetMap', ...over })

describe('camera files', () => {
  it('keep what a pin shows', () => {
    const cams = [camera({ maxSpeedKph: 40, mph: true, headings: [180], name: 'Canal St' }), camera({ maxSpeedKph: 50 }), camera({ kind: 'redLight', source: 'City of Chicago' })]
    const back = decodeCameras({ cameras: cams.map(encodeCamera) })
    expect(back.map(limitLabel)).toEqual(['25 mph', '50 km/h', undefined])
    expect(back[0]).toMatchObject({ lat: 40.7128, lon: -74.006, kind: 'fixedRadar', headings: [180], name: 'Canal St', source: 'OpenStreetMap' })
    expect(back[2]).toMatchObject({ kind: 'redLight', headings: [], source: 'City of Chicago' })
    expect(back[2].name).toBeUndefined()
    const nyc = decodeCameras({ cameras: [true, false].map((approx) => encodeCamera(camera({ source: 'NYC Open Data', approx }))) })
    expect(nyc.map((c) => c.approx)).toEqual([true, undefined])
    expect(decodeCameras({ cameras: [encodeCamera(camera({ headings: [90, 270] }))] })[0].headings).toEqual([90, 270])
  })
  it('leave out rows that are not cameras', () => {
    expect(decodeCameras(null)).toEqual([])
    expect(decodeCameras({ cameras: [null, [1, 2], [91e5, 0, 0, 0, -1], [0, 0, 99, 0, -1], ['a', 0, 0, 0, -1]] })).toEqual([])
  })
  it('are found by the view, across the date line too, and not for a continent', () => {
    expect(tilesIn({ south: 40.6, west: -74.1, north: 40.8, east: -73.9 })).toEqual([tileKey(40.7, -74)])
    expect(tilesIn({ south: 1, west: 179, north: 2, east: 181 })).toEqual(['0_35', '0_-36'])
    expect(tilesIn({ south: 20, west: -130, north: 50, east: -60 })).toEqual([])
  })
  it('says which way one faces', () => {
    expect([0, 44, 180, 359].map((h) => facing(h))).toEqual(['Faces north', 'Faces northeast', 'Faces south', 'Faces north'])
    expect([facing(90, 270), facing(0, 90, 180), facing(0, 2)]).toEqual(['Faces east and west', 'Faces north, east and south', 'Faces north'])
  })
})

describe('the published snapshot', () => {
  const dir = 'public/cameras'
  const index = JSON.parse(readFileSync(`${dir}/index.json`, 'utf8')) as CameraIndex
  const cameras = Object.keys(index.tiles).flatMap((k) => { const list = decodeCameras(JSON.parse(readFileSync(`${dir}/${k}.json`, 'utf8'))); expect(list.length, k).toBe(index.tiles[k]); return list.map((c) => ({ ...c, k })) })
  it('has every file its index names, each camera in its own', () => {
    expect(readdirSync(dir)).toHaveLength(Object.keys(index.tiles).length + 1)
    expect(cameras.filter((c) => tileKey(c.lat, c.lon) !== c.k)).toEqual([])
    expect(TILE_DEG).toBe(5)
    expect(cameras.length).toBeGreaterThan(50_000)
  })
  // The cities' own lists, about as long as they were on December 24, 2026, each inside its city.
  it.each([
    ['City of Chicago', 509, [41.6, -87.95, 42.05, -87.5], ['fixedRadar', 'redLight']],
    ['DC Open Data', 333, [38.79, -77.12, 39, -76.9], ['enforcement', 'fixedRadar', 'redLight']],
    ['City of Edmonton', 68, [53.38, -113.75, 53.72, -113.25], ['redLight']],
    ['City of Toronto', 295, [43.55, -79.65, 43.86, -79.1], ['redLight']],
    ['City of Calgary', 57, [50.84, -114.32, 51.22, -113.85], ['redLight']],
    ['ACT Government', 28, [-35.6, 148.9, -35.1, 149.25], ['averageSpeed', 'fixedRadar', 'redLight']],
  ] as const)('has %s\'s cameras', (source, count, [s, w, n, e], kinds) => {
    const own = cameras.filter((c) => c.source === source)
    expect(own.length).toBeGreaterThan(count * 0.8)
    expect(own.length).toBeLessThan(count * 1.4)
    expect(own.filter((c) => c.lat < s || c.lat > n || c.lon < w || c.lon > e)).toEqual([])
    expect(own.filter((c) => !c.name).length).toBeLessThan(count * 0.05)
    expect([...new Set(own.map((c) => c.kind))].sort()).toEqual([...kinds])
    // The city's word stands alone: no copy of the same camera from OpenStreetMap beside it.
    const copies = own.filter((c) => cameras.some((o) => o.source === 'OpenStreetMap' && o.kind === c.kind && Math.abs(o.lat - c.lat) < 0.0002 && Math.abs(o.lon - c.lon) < 0.0002))
    expect(copies).toEqual([])
  })
  it('has no speed camera from OpenStreetMap within 60 m of a light a city lists', () => {
    const osm = cameras.filter((c) => c.source === 'OpenStreetMap' && c.kind === 'fixedRadar')
    const doubled = cameras.filter((c) => c.kind === 'redLight' && c.source !== 'OpenStreetMap' && c.source !== 'NYC Open Data' && osm.some((o) => Math.abs(o.lat - c.lat) < 0.001 && distanceMeters(o, c) < SAME_CAMERA_M))
    expect(doubled.map((c) => `${c.source}: ${c.name}`)).toEqual([])
  })
  it('says when each source was read, a city\'s never by OpenStreetMap\'s date', () => {
    for (const source of new Set(cameras.map((c) => c.source))) expect(cameraDate(index, source), source).toMatch(/^[A-Z][a-z]{2} \d{1,2}, 20\d\d$/)
    // Each city's by the record beside the scripts, which has the address it was read at and what came.
    const lists = JSON.parse(readFileSync('scripts/camera-lists.json', 'utf8')) as CameraLists
    expect(index.asOf).toEqual(Object.fromEntries(Object.entries(CITY_LISTS).map(([source, files]) => [source, dayRead(lists, files)])))
    expect(Object.keys(lists).sort()).toEqual(Object.values(CITY_LISTS).flat().sort())
    for (const [file, { url, sha256 }] of Object.entries(lists)) { expect(new URL(url).protocol, file).toBe('https:'); expect(sha256, file).toMatch(/^[0-9a-f]{64}$/) }
    expect(cameraDate({ osmBase: '2026-12-20T02:26:35Z', asOf: { 'City of Calgary': '2026-12-24' }, tiles: {} }, 'City of Calgary')).toBe('Dec 24, 2026')
    expect(cameraDate({ osmBase: '2026-12-20T02:26:35Z', tiles: {} }, 'OpenStreetMap')).toBe('Dec 20, 2026')
    expect(cameraDate({ osmBase: '2026-12-20T02:26:35Z', tiles: {} }, 'City of Calgary')).toBeNull()
    expect(cameraDate(null, 'OpenStreetMap')).toBeNull()
  })
  it('covers New York and has none where the law forbids it', () => {
    const near = (lat: number, lon: number, deg: number) => cameras.filter((c) => Math.abs(c.lat - lat) < deg && Math.abs(c.lon - lon) < deg).length
    expect(near(40.72, -73.95, 0.2)).toBeGreaterThan(40)
    // Paris, Berlin, Zürich, Vienna, Brussels, Istanbul.
    expect([[48.86, 2.35], [52.52, 13.4], [47.37, 8.54], [48.2, 16.37], [50.85, 4.35], [41.01, 28.98]].map(([a, b]) => near(a, b, 0.2))).toEqual([0, 0, 0, 0, 0, 0])
    expect(existsSync(`${dir}/8_-15.json`)).toBe(true)
  })
})
