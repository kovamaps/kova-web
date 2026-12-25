import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildBuses, type BusRelation } from './busBuild'
import { busFeatures, busLabel, type BusCity } from './busRoutes'

type P = [number, number]
const route = (ref: string, coordinates: P[], more: Partial<BusRelation['properties']> = {}): BusRelation => ({ geometry: { type: 'LineString', coordinates }, properties: { ref, network: 'City', ...more } })
const city = { id: 'x', lat: 40, osmBase: '2026-12-24T00:00:00Z' }
const A: P = [-74, 40], B: P = [-74, 40.01], C: P = [-74, 40.02], D: P = [-73.99, 40.01]
const shown = (c: BusCity) => busFeatures(c).map((f) => f.properties!.label).sort()

describe('a city\'s bus routes', () => {
  it('are one line per street, with the routes on it', () => {
    const c = buildBuses([route('M2', [A, B, C]), route('M1', [A, B, D])], city)
    expect(shown(c)).toEqual(['M1', 'M1 · M2', 'M2'])
  })
  it('both ways and every variant are one route', () => {
    const c = buildBuses([route('M1', [A, B, C]), route('M1', [C, B, A]), route('M1', [A, B])], city)
    expect([c.routes, shown(c)]).toEqual([['M1'], ['M1']])
  })
  it('leave out coaches, school runs and the night', () => {
    expect(buildBuses([route('N1', [A, B], { by_night: 'only' }), route('F', [A, B], { operator: 'FlixBus' }), route('S', [A, B], { service: 'school' }), route('', [A, B])], city).lines).toEqual([])
  })
  it('are named in order, and not all of forty', () => {
    expect(busLabel(['10', '2', 'M15', '2'])).toBe('2 · 10 · M15')
    expect(busLabel(['1', '2', '3', '4', '5'])).toBe('1 · 2 · 3 +2')
  })
})

describe('the published routes', () => {
  const { cities } = JSON.parse(readFileSync('public/transit/index.json', 'utf8')) as { cities: { id: string }[] }
  it.each(cities.map((c) => c.id))('%s has some', (id) => {
    expect(existsSync(`public/buses/${id}.json`)).toBe(true)
    const c = JSON.parse(readFileSync(`public/buses/${id}.json`, 'utf8')) as BusCity
    expect(c.lines.length).toBeGreaterThan(20)
    expect(c.lines.every(([on]) => on.every((i) => !!c.routes[i]))).toBe(true)
  })
})
