// @ts-expect-error Mapbox ships the validator without types
import { validate } from 'mapbox-gl/dist/style-spec/index.cjs'
import type { Map as MapboxMap } from 'mapbox-gl'
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { toFeatures } from './indoor'
import { STATION_LAYERS, installStation, setUnderground } from './stationLayers'
import { metresTo, isPlan, onLevel, openingLevel, planOf } from './venuePlan'
import type { Venue } from './venues'
import { withWorld, type WorldVenue } from './worldVenues'

const venue: Venue = { name: 'Hall', shortName: 'Hall', latitude: 40, longitude: -74, radius: 200, kind: 'station' }
type El = Parameters<typeof toFeatures>[0][number]
let id = 1
const shop = (level: string, dLat = 0, tags = {}): El => ({ type: 'node', id: id++, lat: 40 + dLat, lon: -74, tags: { shop: 'clothes', name: `Shop ${id}`, level, ...tags } })
const rect = (d: number, tags: Record<string, string>): El => ({ type: 'way', id: id++, tags, geometry: [[-d, -d], [d, -d], [d, d], [-d, d], [-d, -d]].map(([x, y]) => ({ lat: 40 + y, lon: -74 + x })) })
const many = (n: number, level: string, dLat = 0) => Array.from({ length: n }, () => shop(level, dLat))
const labels = (els: El[]) => { const p = planOf(toFeatures(els), venue); return p.levels.map(p.nameOf) }

describe('a venue\'s floors', () => {
  it('are its own, not the block\'s', () => { expect(labels([...many(4, '0'), ...many(4, '-1'), ...many(9, '47', 0.01)])).toEqual(['G', 'B1']) })
  it('leave out stray tags and the office upstairs, but not a thin floor between two', () => {
    expect(labels([...many(5, '0'), ...many(1, '-1'), ...many(5, '-2'), ...many(1, '34')])).toEqual(['G', 'B1', 'B2'])
  })
  it('take in ramps and landings, but keep a signed half floor', () => {
    expect(labels([...many(5, '0'), ...many(5, '-0.5'), ...many(5, '0.7'), ...many(5, '1')])).toEqual(['1', 'G'])
    expect(labels([...many(4, '3'), ...Array.from({ length: 4 }, () => shop('3.5', 0, { 'level:ref': '3A' })), ...many(4, '4')])).toEqual(['4', '3A', '3'])
  })
  it('go by words only when every floor has one', () => {
    const signed = (l: string, ref: string) => Array.from({ length: 3 }, () => shop(l, 0, { 'level:ref': ref }))
    expect(labels([...signed('0', 'EG'), ...signed('-1', 'UG')])).toEqual(['EG', 'UG'])
    expect(labels([...signed('0', 'EG'), ...many(3, '-1')])).toEqual(['G', 'B1'])
  })
  it('leave a smaller venue beside it its own', () => {
    const hall: Venue = { ...venue, shortName: 'Annex', latitude: 40.0012, radius: 60 }
    const plan = planOf(toFeatures([...many(4, '-1'), ...many(9, '0', 0.0012)]), venue, [venue, hall])
    expect(plan.levels).toEqual([-1])
  })
  it('open at the street, or on the nearest floor that is mapped', () => {
    expect(openingLevel(planOf(toFeatures([...many(15, '0'), ...many(15, '-1')]), venue))).toBe(0)
    expect(openingLevel(planOf(toFeatures([...many(4, '0'), ...many(15, '-1')]), venue))).toBe(-1)
  })
  it('of a mall are never its car park, nor a street floor with a few of its shops', () => {
    const mall: Venue = { ...venue, kind: 'mall' }, opens = (els: El[], v = mall) => openingLevel(planOf(toFeatures(els), v), v.kind)
    const parking = (level: string): El[] => Array.from({ length: 20 }, (_, i) => rect(0.0001 + i / 1e6, { amenity: 'parking', name: `Parking P${i}`, indoor: 'room', level }))
    expect(opens([...parking('0'), ...many(30, '1'), ...many(14, '2')])).toBe(1)
    expect(opens([...parking('-1'), ...many(3, '0'), ...many(30, '1')])).toBe(1)
    // Les 4 Temps: a street floor mapped as a plan, with a few of the shops.
    const rooms = Array.from({ length: 16 }, (_, i) => rect(0.0002 + i / 1e6, { indoor: 'room', level: '0' }))
    expect([opens([...rooms, ...many(4, '0'), ...many(60, '1')]), opens([...rooms, ...many(4, '0'), ...many(60, '1')], venue)]).toEqual([1, 0])
    // Shops on the street's floor, if not as many as upstairs: that is where people come in.
    expect(opens([...many(20, '0'), ...many(40, '1')])).toBe(0)
  })
})

describe('what is drawn', () => {
  it('leaves out shops across the street once the walls are known', () => {
    const plan = planOf(toFeatures([rect(0.0005, { building: 'train_station' }), ...many(5, '0'), ...many(3, '0', 0.0012)]), venue)
    expect(onLevel(plan, 0).filter((f) => f.geometry.type === 'Point' && !f.properties?.label)).toHaveLength(5)
  })
  it('keeps the walls on every floor, and needs more than a few shops to be a plan', () => {
    const plan = planOf(toFeatures([rect(0.0005, { building: 'train_station' }), ...many(5, '0'), ...many(14, '-1')]), venue)
    expect(onLevel(plan, 0).some((f) => f.properties?.kind === 'footprint')).toBe(true)
    expect([isPlan(onLevel(plan, 0)), isPlan(onLevel(plan, -1))]).toEqual([false, true])
  })
  it('gives a railway its platforms, tracks and ways in', () => {
    const el = (tags: Record<string, string>) => toFeatures([rect(0.0001, tags)])[0]?.properties
    expect(el({ railway: 'platform', ref: '7', level: '-3' })).toMatchObject({ kind: 'platform', name: 'Platform 7', levels: [-3] })
    expect(el({ railway: 'platform', name: '34th Street - Penn Station', destination: 'Uptown & Queens', level: '-1' })!.name).toBe('Uptown & Queens')
    const track = toFeatures([{ type: 'way', id: 9, tags: { railway: 'rail', level: '-3', 'railway:track_ref': '14' }, geometry: [{ lat: 40, lon: -74 }, { lat: 40.001, lon: -74 }] }])
    expect(track.map((f) => [f.geometry.type, f.properties!.name])).toEqual([['LineString', 'Track 14']])
    const [way, lift] = toFeatures([{ type: 'node', id: 7, lat: 40, lon: -74, tags: { railway: 'subway_entrance' } }, { type: 'node', id: 8, lat: 40, lon: -74, tags: { highway: 'elevator', level: '-1;0' } }]).map((f) => f.properties!)
    expect([way.kind, way.badge, way.levels, lift.badge, lift.levels]).toEqual(['entrance', 'rail', [0], 'elevator', [-1, 0]])
  })
  it('a platform that runs under the hall next door is on both plans, and platforms are a plan', () => {
    const hall: Venue = { ...venue, shortName: 'Annex', latitude: 40.0012, radius: 60 }
    const platform = (n: number): El => ({ type: 'way', id: id++, tags: { railway: 'platform', ref: String(n), level: '-3' }, geometry: [[0.0012, 0], [0, 0], [0, 0.0001], [0.0012, 0.0001], [0.0012, 0]].map(([y, x]) => ({ lat: 40 + y, lon: -74 + x })) })
    const all = toFeatures([1, 2, 3, 4].map(platform))
    for (const v of [venue, hall]) { const p = planOf(all, v, [venue, hall]); expect([p.levels, isPlan(onLevel(p, -3))]).toEqual([[-3], true]) }
  })
  it('takes a stadium\'s outline only where the snapshot marks it', () => {
    expect(toFeatures([rect(0.001, { leisure: 'stadium', building: 'yes' })])).toEqual([])
    expect(toFeatures([rect(0.001, { 'kova:footprint': 'yes' })])[0].properties!.kind).toBe('footprint')
  })
  it('Penn Station\'s B1 has its concourses, shops, ticket machines and the lifts to the tracks', () => {
    const { elements } = JSON.parse(readFileSync('public/venues/penn-station.json', 'utf8')) as { elements: El[] }
    const names = onLevel(planOf(toFeatures(elements), { ...venue, latitude: 40.7506, longitude: -73.9935 }), -1).map((f) => String(f.properties?.name ?? ''))
    for (const n of ['East End Concourse (NJ Transit)', 'Primo! Cappuccino', 'Tickets', 'Ticket machine', 'Tracks 1/2', 'Tracks 9/10']) expect(names).toContain(n)
  })
  it('Penn Station\'s lifts stand by the platforms of the tracks they name', () => {
    const { elements } = JSON.parse(readFileSync('public/venues/penn-station.json', 'utf8')) as { elements: El[] }
    const lifts = elements.filter((e) => e.type === 'node' && /^Tracks \d/.test(e.tags?.name ?? ''))
    expect(lifts).toHaveLength(5)
    const ring = (e: El) => (e.geometry ?? []).flatMap((p) => (p ? [[p.lon, p.lat] as [number, number]] : []))
    for (const lift of lifts) {
      const [, platform] = elements.filter((e) => e.tags?.railway === 'platform' && e.tags.level === '-3').map((e) => [metresTo(lift.lat!, lift.lon!, ring(e)), e.tags!.ref] as const).sort((a, b) => a[0] - b[0])[0]
      expect(`${lift.tags!.name}: platform ${platform}`).toBe(`${lift.tags!.name}: platform ${Number(/\/(\d+)/.exec(lift.tags!.name)![1]) / 2}`)
    }
  })
  it('reads a platform\'s tracks', () => {
    expect(toFeatures([rect(0.0001, { indoor: 'area', ref: '32;33', level: '0' })])[0].properties!.name).toBe('32 · 33')
    // Numbers no sign has: a stop's in the timetable, a landlord's for a shop.
    expect(toFeatures([rect(0.0001, { railway: 'platform', ref: '700208', level: '-1' })])[0].properties!.name).toBe('')
    expect(toFeatures([rect(0.0001, { indoor: 'room', ref: 'A3Z5L8', level: '0' })])[0].properties!.name).toBe('')
  })
  it.each([true, false])('is made of valid layers (dark %s)', (dark) => {
    const layers = new Map<string, object>(), sources = new Map<string, unknown>()
    const map = { getStyle: () => ({ imports: [{}] }), hasImage: () => true, addImage() {}, getLayer: (i: string) => layers.get(i), removeLayer: (i: string) => layers.delete(i), getSource: (i: string) => sources.get(i), addSource: (i: string, s: unknown) => sources.set(i, s), addLayer: (l: { id: string }) => layers.set(l.id, l) }
    globalThis.document ??= { createElement: () => ({ getContext: () => null }) } as unknown as Document
    installStation(map as unknown as MapboxMap, dark)
    installStation(map as unknown as MapboxMap, dark)
    expect([...layers.keys()]).toEqual(STATION_LAYERS)
    expect(validate({ version: 8, glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf', sources: Object.fromEntries(sources), layers: [...layers.values()].map((l) => ({ ...l, slot: undefined })).map(({ slot: _, ...l }) => l) }).map((e: { message: string }) => e.message)).toEqual([])
  })
})

describe('a floor below the street', () => {
  it('fades the streets behind it, and still does after the style reloads', () => {
    const layers = new Map<string, any>() // eslint-disable-line @typescript-eslint/no-explicit-any
    const map = { getStyle: () => ({ imports: [{}] }), hasImage: () => true, addImage() {}, getLayer: (i: string) => layers.get(i), removeLayer: (i: string) => layers.delete(i), getSource: () => ({}), addLayer: (l: { id: string }) => layers.set(l.id, l), setPaintProperty: (i: string, k: string, v: unknown) => { layers.get(i).paint[k] = v } } as unknown as MapboxMap
    const veil = () => layers.get('indoor-veil').paint['fill-opacity'].at(-1)
    installStation(map, false)
    expect(veil()).toBe(0)
    setUnderground(map, true, false)
    expect(veil()).toBeGreaterThan(0.5)
    layers.clear()
    installStation(map, true)
    expect(veil()).toBeGreaterThan(0.5)
    setUnderground(map, false, true)
    expect(veil()).toBe(0)
  })
})

describe('the published venues', () => {
  const { venues } = JSON.parse(readFileSync('public/venues/index.json', 'utf8')) as { venues: WorldVenue[] }
  it.each(venues.map((v) => [v.id, v] as const))('%s opens on a plan', (vid, v) => {
    expect(existsSync(`public/venues/${vid}.json`)).toBe(true)
    const plan = planOf(toFeatures(JSON.parse(readFileSync(`public/venues/${vid}.json`, 'utf8')).elements), v)
    const opens = onLevel(plan, openingLevel(plan, v.kind))
    expect(isPlan(opens)).toBe(true)
    if (v.kind === 'mall') {
      const shops = (list: GeoJSON.Feature[]) => list.filter((f) => f.properties!.point && ['shop', 'books', 'food', 'coffee', 'bar'].includes(f.properties!.badge)).length
      expect(shops(opens), 'shops where it opens').toBeGreaterThanOrEqual(Math.max(1, Math.max(...plan.levels.map((l) => shops(onLevel(plan, l)))) / 4))
      expect(opens.filter((f) => f.properties!.point && f.properties!.badge === 'parking').length).toBeLessThan(shops(opens))
    }
    expect(new Set(plan.levels.map(plan.nameOf)).size).toBe(plan.levels.length)
  })
  it('give way to Tower\'s own, which gets their plan', () => {
    const w = { ...venue, id: 'hall', shortName: 'World Hall' }
    expect(withWorld([venue], [w])).toEqual([{ ...venue, id: 'hall' }])
    expect(withWorld([], [w])).toEqual([w])
  })
})
