// @ts-expect-error Mapbox ships the validator without types
import { validate } from 'mapbox-gl/dist/style-spec/index.cjs'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { badgeRow, inkOn, lineFeatures, lineName, overlaps, stationFeatures, type CityEntry, type TransitCity } from './transitCities'
import { BUS_ROUTES, CITY_LINES, CITY_STATIONS, coveredArea, transitLayers } from './transitLayers'

const read = <T,>(f: string) => JSON.parse(readFileSync(`public/transit/${f}.json`, 'utf8')) as T
const { cities } = read<{ cities: CityEntry[] }>('index')
const drawn = cities.map((c) => ({ box: c.box, lines: read<TransitCity>(c.id).lines }))

describe('badges', () => {
  it('are bullets for letters and one dot for each named line\'s colour', () => {
    expect(badgeRow([['A', '#0062cf'], ['A', '#0062cf'], ['Victoria', '#0098d4'], ['JSQ via HOB', '#0062cf']])).toBe('A~0062cf|~0098d4')
    expect(badgeRow([])).toBe('')
  })
  it('have black letters on yellow and white on red', () => { expect([inkOn('#f6bc26'), inkOn('#d82233')]).toEqual(['#000000', '#ffffff']) })
  it('name a branch along its line, but not a ferry\'s code', () => {
    expect(lineName({ refs: ['A', 'Babylon', 'PI-H14-BPC-11'], network: '' })).toBe('Babylon')
  })
})

describe('the published cities', () => {
  it.each(cities.map((c) => [c.id, c] as const))('%s is whole and inside its box', (id, entry) => {
    const c = read<TransitCity>(id)
    expect(c.id).toBe(id)
    expect(c.stations.length).toBeGreaterThan(5)
    const lines = lineFeatures(c), [s, w, n, e] = entry.box
    for (const f of lines) {
      const at = (f.geometry as GeoJSON.LineString).coordinates
      expect(at.length).toBeGreaterThan(1)
      expect(at.every(([x, y]) => x > w - 0.1 && x < e + 0.1 && y > s - 0.1 && y < n + 0.1)).toBe(true)
      expect(f.properties!.colour).toMatch(/^#[0-9a-f]{6}$/)
    }
    expect(stationFeatures(c).every((f) => f.properties!.name)).toBe(true)
  })
  it('New York has the MTA\'s colours, and local stops only the locals', () => {
    const c = read<TransitCity>('newyork')
    const at = (name: string, lat: number) => c.stations.find((s) => s.name === name && Math.abs(s.lat - lat) < 0.002)
    expect(at('18 St', 40.741)?.lines).toEqual([['1', '#d82233']])
    expect(at('Times Sq-42 St', 40.7555)?.lines.map((l) => l[0])).toEqual(expect.arrayContaining(['1', '2', '3', '7', 'N', 'Q', 'R', 'S']))
    expect(c.stations.some((s) => s.networks.includes('LIRR'))).toBe(true)
    expect(overlaps(cities.find((x) => x.id === 'newyork')!, { south: 40.7, west: -74, north: 40.71, east: -73.99 })).toBe(true)
  })
})

describe('the layers', () => {
  it.each([[true, 'streets'], [false, 'streets'], [true, null]] as const)('are valid Mapbox style layers (dark %s, street tiles %s)', (dark, streets) => {
    const data = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }
    const layers = transitLayers(dark, streets, drawn).map((l) => l.layer)
    expect(validate({ version: 8, glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf', sources: { [CITY_LINES]: data, [CITY_STATIONS]: data, [BUS_ROUTES]: data, streets: { type: 'vector', url: 'mapbox://mapbox.mapbox-streets-v8' } }, layers }).map((e: { message: string }) => e.message)).toEqual([])
    expect(new Set(layers.map((l) => l.id)).size).toBe(layers.length)
  })
  it('buses are dashes under the solid rail lines', () => {
    const at = (id: string) => transitLayers(false, 'streets', drawn).findIndex((l) => l.layer.id === id)
    const paint = (id: string) => transitLayers(false, 'streets', drawn)[at(id)].layer.paint as Record<string, unknown>
    expect(paint('kova-bus-routes')['line-dasharray']).toBeTruthy()
    expect(paint('kova-city-lines')['line-dasharray']).toBeUndefined()
    expect(at('kova-bus-casing')).toBeLessThan(at('kova-bus-routes'))
    expect(at('kova-bus-routes')).toBeLessThan(at('kova-city-casing'))
  })
  it('the tiles\' own rails stop where a city or Florida is drawn', () => {
    expect(coveredArea(drawn).coordinates).toHaveLength(cities.length + 1)
    expect(coveredArea([]).coordinates).toHaveLength(1)
  })
  it('the tiles\' own ferries stop only where a city has ferries of its own', () => {
    const none = drawn.filter((c) => !c.lines.some((l) => l.mode === 'ferry'))
    expect(none.length).toBeGreaterThan(0)
    expect(coveredArea(none, true).coordinates).toHaveLength(1)
    expect(coveredArea(drawn, true).coordinates).toHaveLength(cities.length - none.length + 1)
  })
})
