import { describe, expect, it } from 'vitest'
import { airportService, buildAirport, busStopName, gateLabel, isBehindTheScenes, landside, pointOf, serviceNamed, terminalsServed, transitDetail, type OsmElement } from './airportBuild'
import { floorsLabel } from './airportDirectory'

const LAT = 40.64, LON = -73.78
const m = 1 / 111_320 // one metre of latitude, close enough for longitude here too
let next = 1
const node = (tags: Record<string, string>, x = 0, y = 0): OsmElement => ({ type: 'node', id: next++, tags, lat: LAT + y * m, lon: LON + x * m })
/** A square building `size` metres to a side, its lower left corner at x, y. */
const block = (tags: Record<string, string>, x: number, y: number, size = 100): OsmElement => ({
  type: 'way', id: next++, tags,
  geometry: [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]].map(([a, b]) => ({ lat: LAT + b * m, lon: LON + a * m })),
})
const T4 = block({ aeroway: 'terminal', name: 'Terminal 4' }, 0, 0)
const build = (...els: OsmElement[]) => buildAirport([T4, ...els], { code: 'TST', latitude: LAT, longitude: LON, radius: 1000, osmBase: '2026-12-22T00:00:00Z' })
const names = (...els: OsmElement[]) => build(...els).places.map((p) => p.name)

describe('names', () => {
  it('reads gates as their signs do', () => {
    expect(gateLabel({ ref: '7' })).toBe('Gate 7')
    expect(gateLabel({ name: 'Gate B22' })).toBe('B22')
    expect(gateLabel({ ref: 'A1;A2' })).toBe('A1/A2')
    expect(gateLabel({ name: 'Boarding area for regional flights', ref: 'C3' })).toBe('C3')
    expect(gateLabel({})).toBeNull()
  })
  it('says which "Terminal B" is a bus stop, and what it is on', () => {
    expect(busStopName('LGA Terminal B')).toBe('Terminal B Bus Stop')
    expect(busStopName('Lefferts Blvd Stop')).toBe('Lefferts Blvd Stop')
    expect(transitDetail({ highway: 'bus_stop', route_ref: 'M60-SBS;Q70-SBS' })).toBe('M60 SBS, Q70 SBS')
    expect(transitDetail({ railway: 'station', network: 'AirTrain JFK' })).toBe('AirTrain JFK')
    expect(transitDetail({ amenity: 'taxi', network: 'x' })).toBeUndefined()
  })
  it('finds the terminals a stop is named for', () => {
    expect(terminalsServed('Terminal C Bus Stop')).toEqual(['Terminal C'])
    expect(terminalsServed('Terminals 5 6')).toEqual(['Terminal 5', 'Terminal 6'])
    expect(terminalsServed('Howard Beach')).toEqual([])
  })
  it('knows kinds by tag, or by name where mappers only name them', () => {
    expect(airportService({ aeroway: 'security_check' })).toBe('security_check')
    expect(airportService({ aeroway: 'security_check', access: 'private' })).toBeNull()
    expect(serviceNamed('Delta Sky Club')).toBe('lounges')
    expect(serviceNamed('Baggage Claim 3')).toBe('baggage')
    expect(serviceNamed('Hudson')).toBeNull()
    expect(landside({ amenity: 'parking', parking: 'multi-storey' })).toBe('parking_garage')
    expect(isBehindTheScenes('Employee Lot 7')).toBe(true)
  })
})

describe('building an airport file', () => {
  it('puts places in their terminal and leaves out the ones that are in none', () => {
    const { places } = build(node({ shop: 'books', name: 'In', level: '2' }, 50, 50), node({ shop: 'books', name: 'Street', level: '1' }, 400, 400))
    expect(places).toMatchObject([{ name: 'In', terminal: 'Terminal 4', category: 'shops', floors: [2] }])
  })
  it('lists a place without a mapped floor and claims none for it', () => {
    const [p] = build(node({ amenity: 'cafe', name: 'Cafe', 'within:terminal': 'yes' }, 50, 50)).places
    expect(p).toMatchObject({ name: 'Cafe', category: 'food' })
    expect(p).not.toHaveProperty('floors')
  })
  it('counts floors as signs do where mappers start at 0, but leaves basements', () => {
    const { places } = build(node({ amenity: 'toilets', level: '0' }, 20, 20), node({ shop: 'gift', name: 'Up', level: '1' }, 50, 50), node({ shop: 'gift', name: 'Down', level: '-1' }, 80, 80))
    expect(Object.fromEntries(places.map((p) => [p.name, p.floors]))).toEqual({ Restroom: [1], Up: [2], Down: [-1] })
  })
  it('keeps the numbers of a building whose top shop already stands on its top floor', () => {
    const hall = block({ aeroway: 'terminal', name: 'Terminal B', 'building:levels': '4' }, 300, 0)
    const { places } = build(hall, node({ amenity: 'toilets', level: '0' }, 320, 20), node({ amenity: 'cafe', name: 'Hall', level: '4' }, 350, 50))
    expect(places.find((p) => p.name === 'Hall')?.floors).toEqual([4])
  })
  it('calls a floor what its sign says (level:ref), everywhere on that floor, and counts past none', () => {
    const { places } = build(node({ shop: 'gift', name: 'Signed', level: '3.5', 'level:ref': '3A' }, 20, 20), node({ shop: 'gift', name: 'Beside', level: '3.5' }, 50, 50), node({ amenity: 'toilets', level: '0' }, 80, 80))
    const by = Object.fromEntries(places.map((p) => [p.name, p]))
    expect(floorsLabel(by.Signed.floors, by.Signed.signs)).toBe('Level 3A')
    expect(floorsLabel(by.Beside.floors, by.Beside.signs)).toBe('Level 3A')
    expect(by.Restroom).toMatchObject({ floors: [1] })
    expect(by.Restroom).not.toHaveProperty('signs')
  })
  it('never states an inferred gate floor', () => {
    const [guess, known] = build(node({ aeroway: 'gate', ref: 'A2', level: '3', 'level:inferred': 'jet_bridge' }, 50, 90), node({ aeroway: 'gate', ref: 'A3', level: '3' }, 90, 90)).places
    expect(guess).not.toHaveProperty('floors')
    expect(known.floors).toEqual([3])
  })
  it('makes one row of a gate mapped twice, and two of one gate name in two terminals', () => {
    const T5 = block({ aeroway: 'terminal', name: 'Terminal 5' }, 300, 0)
    const rows = build(T5, node({ aeroway: 'gate', ref: '1', level: '2' }, 10, 90), node({ aeroway: 'gate', ref: '1', level: '3' }, 20, 90), node({ aeroway: 'gate', ref: '1' }, 350, 50)).places
    expect(rows.map((g) => [g.name, g.terminal, g.floors])).toEqual([['Gate 1', 'Terminal 4', [2, 3]], ['Gate 1', 'Terminal 5', undefined]])
  })
  it('drops the unfloored twin of a place, but keeps a second branch', () => {
    const { places } = build(
      node({ shop: 'news', name: 'Hudson', 'within:terminal': 'yes' }, 50, 50), node({ shop: 'news', name: 'Hudson', level: '2' }, 53, 50), node({ shop: 'news', name: 'Hudson', level: '2' }, 90, 50))
    expect(places.map((p) => p.floors)).toEqual([[2], [2]])
  })
  it('lists stops, curbs and garages outside, under the terminals they name, without staff lots', () => {
    const { places } = build(
      node({ highway: 'bus_stop', name: 'Terminal 4', route_ref: 'B15' }, 150, 20), node({ amenity: 'taxi' }, 150, 40),
      node({ amenity: 'parking', name: 'Employee Lot' }, 200, 40), node({ amenity: 'parking', name: 'Private', access: 'private' }, 200, 60))
    expect(places).toEqual([
      expect.objectContaining({ name: 'Terminal 4 Bus Stop', category: 'transit', serves: ['Terminal 4'], detail: 'B15' }),
      expect.objectContaining({ name: 'Taxi', category: 'ground' }),
    ])
    expect(places.every((p) => p.terminal === undefined && p.floors === undefined)).toBe(true)
  })
  it('leaves out private rooms, benches, unnamed rooms and closed terminals', () => {
    expect(names(node({ amenity: 'cafe', name: 'Crew cafe', access: 'private', level: '1' }, 50, 50), node({ amenity: 'bench', name: 'Bench', level: '1' }, 50, 50), node({ indoor: 'room', name: 'Room 12', level: '1' }, 50, 50))).toEqual([])
    expect(build(block({ aeroway: 'terminal', name: 'Terminal 7', building: 'demolished' }, 300, 0)).outlines.map((o) => o.terminal)).toEqual(['Terminal 4'])
  })
  it('names a concourse after the terminal it joins, unless it joins two', () => {
    const pier = block({ aeroway: 'terminal', name: 'Eastern Concourse' }, 100, 0)
    expect(build(pier).outlines.map((o) => o.terminal)).toEqual(['Terminal 4', 'Terminal 4'])
    const T5 = block({ aeroway: 'terminal', name: 'Terminal 5' }, 200, 0)
    expect(build(pier, T5).outlines.map((o) => o.terminal).sort()).toEqual(['Eastern Concourse', 'Terminal 4', 'Terminal 5'])
  })
  it('gives the same file whatever order the cells are read in', () => {
    const els = [node({ shop: 'a', name: 'A', level: '1' }, 10, 10), node({ aeroway: 'gate', ref: 'A2' }, 50, 90), node({ amenity: 'cafe', name: 'B', level: '2' }, 60, 60)]
    expect(build(...els)).toEqual(build(...[...els].reverse(), ...els))
  })
  it('puts a courtyard-shaped place on its walls, not in the hole', () => {
    const c = pointOf({ type: 'way', id: 1, tags: {}, geometry: [[0, 0], [100, 0], [100, 100], [80, 100], [80, 20], [20, 20], [20, 100], [0, 100], [0, 0]].map(([x, y]) => ({ lat: y * m, lon: x * m })) })!
    expect(c.lon / m < 21 || c.lon / m > 79 || c.lat / m < 21).toBe(true)
  })
})
