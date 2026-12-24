import { describe, expect, it } from 'vitest'
import { BANNED, facingTraffic, mergeCameras, osmMapCameras, parseChicago, parseDC, withoutBanned, type Countries } from './cameraBuild'
import type { MapCamera } from './cameraTiles'

const node = (id: number, lat: number, lon: number, tags: Record<string, string> = {}) => ({ type: 'node' as const, id, lat, lon, tags })
const cam = (lat: number, lon: number, over: Partial<MapCamera> = {}): MapCamera => ({ id: '', lat, lon, kind: 'fixedRadar', headings: [], source: 'OpenStreetMap', ...over })
const square = (west: number, south: number, size: number) => ({ type: 'Polygon' as const, coordinates: [[[west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south]]] })

describe('building the camera files', () => {
  it('reads limits in their own unit, and drops slips of the keyboard', () => {
    const got = osmMapCameras([node(1, 40, -74, { highway: 'speed_camera', maxspeed: '25 mph' }), node(2, 48, 2, { highway: 'speed_camera', maxspeed: '50' }), node(3, 41, -74, { highway: 'speed_camera', maxspeed: '999' })])
    expect(got.map((c) => [c.maxSpeedKph, !!c.mph])).toEqual([[40, true], [50, false], [undefined, false]])
  })
  it('keeps other enforcement by its rule, and no tolls', () => {
    const got = osmMapCameras([node(1, 40, -74, { highway: 'speed_camera', enforcement: 'bus_lane' }), node(2, 40, -75, { highway: 'toll_gantry' })])
    expect(got.map((c) => [c.kind, c.name])).toEqual([['enforcement', 'Bus lane']])
  })
  it('a city\'s own record replaces OpenStreetMap\'s copy beside it', () => {
    const city = cam(41.8, -87.6, { source: 'City of Chicago' })
    expect(mergeCameras([city], [cam(41.8003, -87.6), cam(41.81, -87.6)]).map((c) => c.source)).toEqual(['City of Chicago', 'OpenStreetMap'])
  })
  it('a camera checking eastbound traffic faces west', () => {
    expect([facingTraffic('EB'), facingTraffic('NB'), facingTraffic(undefined)]).toEqual([[270], [180], []])
  })
  it('reads the cities\' files', () => {
    expect(parseChicago([{ latitude: '41.9', longitude: '-87.7', address: '4909 N Cicero Ave', first_approach: 'NB' }, { address: 'nowhere' }], 'fixedRadar')).toMatchObject([{ lat: 41.9, name: '4909 N Cicero Ave', headings: [180] }])
    expect(parseDC({ features: [{ properties: { CAMERA_LATITUDE: 38.9, CAMERA_LONGITUDE: -77, ENFORCEMENT_TYPE: 'Speed', ACTIVE_STATUS: 'Inactive' } }] })).toEqual([])
  })
  it('leaves out countries that forbid marking them, and 2 km over their border', () => {
    const others = BANNED.filter((c) => c !== 'FR').map((c, i) => ({ properties: { ISO_A2_EH: c }, geometry: square(100 + i, -60, 0.5) }))
    const countries = { features: [{ properties: { ISO_A2: '-99', ISO_A2_EH: 'FR' }, geometry: square(0, 45, 2) }, ...others] } as unknown as Countries
    expect(withoutBanned([cam(46, 1), cam(46, 2.01), cam(46, 2.1)], countries).map((c) => c.lon)).toEqual([2.1])
    // An outline missing from the file must stop the build, not let its cameras in.
    expect(() => withoutBanned([], { features: [] })).toThrow()
  })
})
