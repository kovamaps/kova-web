// @ts-expect-error Mapbox ships the validator without types
import { validate } from 'mapbox-gl/dist/style-spec/index.cjs'
import type { Map as MapboxMap } from 'mapbox-gl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AIRPORT_LAYERS, AirportLayers, INDOOR_TAP_LAYERS, TIERS, describeIndoorPlaces, indoorPlaceAt } from './indoorLayers'
import { FLOOR_FADE_MS } from './airportFloors'
import type { IndoorFloor } from './mapboxIndoor'

/** Just enough of a map to hold layers and hand out frames. */
function fakeMap(imports = true) {
  const layers = new Map<string, any>(), sources = new Map<string, any>(), on = new Map<string, Set<() => void>>() // eslint-disable-line @typescript-eslint/no-explicit-any
  let loaded = true
  const map = {
    layers, sources, hits: [] as unknown[],
    frame() { for (const f of [...(on.get('render') ?? [])]) f() },
    set tilesLoaded(v: boolean) { loaded = v },
    getStyle: () => ({ imports: imports ? [{}] : [] }),
    hasImage: () => true, addImage: () => {},
    getSource: (id: string) => sources.get(id), addSource: (id: string, s: unknown) => sources.set(id, s),
    getLayer: (id: string) => layers.get(id), removeLayer: (id: string) => layers.delete(id),
    addLayer: (l: { id: string }) => { layers.set(l.id, structuredClone(l)) },
    setFilter: (id: string, f: unknown) => { layers.get(id).filter = f },
    setPaintProperty: (id: string, k: string, v: unknown) => { layers.get(id).paint[k] = v },
    setLayoutProperty: (id: string, k: string, v: unknown) => { (layers.get(id).layout ??= {})[k] = v },
    on: (e: string, f: () => void) => { on.set(e, (on.get(e) ?? new Set()).add(f)) }, off: (e: string, f: () => void) => { on.get(e)?.delete(f) },
    isSourceLoaded: () => loaded, triggerRepaint: () => {},
    queryRenderedFeatures: () => map.hits,
    listeners: () => on.get('render')?.size ?? 0,
  }
  return map
}
const floors = ['1', '2'].map((n) => ({ id: `t${n}`, structureIds: ['t'] })).concat({ id: 'u1', structureIds: ['u'] }) as unknown as IndoorFloor[]
const setup = (imports?: boolean) => {
  const map = fakeMap(imports)
  const l = new AirportLayers(map as unknown as MapboxMap)
  l.install(false, ['t1'], true)
  return { map, l }
}
const plans = (map: ReturnType<typeof fakeMap>) => [...map.layers.values()].filter((l) => l.type === 'fill' && l['source-layer'] === 'indoor_floorplan')
/** The floors of the plan sets that aren't faded out. */
const drawn = (map: ReturnType<typeof fakeMap>) => plans(map).filter((l) => l.paint['fill-opacity'].at(-1) > 0).map((l) => JSON.stringify(l.filter))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) }) // no canvas: the badges are drawn in the browser
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('the airport\'s layers', () => {
  it.each([true, false])('are valid Mapbox style layers (dark %s), in the order given', (dark) => {
    const map = fakeMap()
    new AirportLayers(map as unknown as MapboxMap).install(dark, ['t1'], true)
    expect([...map.layers.keys()]).toEqual(AIRPORT_LAYERS)
    const style = { version: 8, glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf', sources: { 'kova-indoor': { type: 'vector', url: 'mapbox://mapbox.indoor-v3' } }, layers: [...map.layers.values()].map(({ slot: _, ...l }) => l) }
    expect(validate(style).map((e: { message: string }) => e.message)).toEqual([])
  })
  it('go back on once after a style reload', () => {
    const { map, l } = setup()
    l.install(true, ['t1'], true)
    expect(map.layers.size).toBe(AIRPORT_LAYERS.length)
  })
  it('add symbols by zoom: gates and wayfinding, shops, restrooms, services, connectors', () => {
    expect(Object.fromEntries(TIERS.map((t) => [t.id, t.minzoom]))).toEqual({ wayfinding: 15.9, shops: 16.3, restrooms: 16.8, services: 17.2, connectors: 17.5 })
    expect(INDOOR_TAP_LAYERS.every((id) => AIRPORT_LAYERS.includes(id))).toBe(true)
  })
})

describe('changing floors', () => {
  it('crossfades: the new floor is cut while the old one still shows, then they trade', () => {
    const { map, l } = setup()
    map.tilesLoaded = false
    l.show(['t2'], floors)
    expect(drawn(map).join()).toContain('t1')
    map.frame(); map.frame()
    expect(drawn(map).join()).not.toContain('t2')
    map.tilesLoaded = true
    map.frame()
    expect(drawn(map).join()).toContain('t2')
    expect(drawn(map).join()).not.toContain('t1')
    expect(plans(map)[0].paint['fill-opacity-transition']?.duration ?? FLOOR_FADE_MS).toBe(FLOOR_FADE_MS)
    expect(map.listeners()).toBe(0)
  })
  it('never waits long for tiles', () => {
    const { map, l } = setup()
    map.tilesLoaded = false
    l.show(['t2'], floors)
    vi.advanceTimersByTime(300)
    expect(drawn(map).join()).toContain('t2')
    expect(map.listeners()).toBe(0)
  })
  it('ends on the last floor asked for when tapped quickly', () => {
    const { map, l } = setup()
    map.tilesLoaded = false
    l.show(['t2'], floors); l.show(['t1'], floors); l.show(['t2'], floors)
    vi.advanceTimersByTime(1000)
    expect(drawn(map)).toHaveLength(1)
    expect(drawn(map)[0]).toContain('t2')
  })
  it('does not fade when a neighbour\'s tiles arrive', () => {
    const { map, l } = setup()
    l.show(['t1', 'u1'], floors)
    expect(drawn(map).join()).toContain('u1')
    expect(map.listeners()).toBe(0)
  })
  it('stops waiting when it is put away', () => {
    const { map, l } = setup()
    map.tilesLoaded = false
    l.show(['t2'], floors)
    l.dispose()
    expect(map.listeners()).toBe(0)
    vi.advanceTimersByTime(1000)
    expect(drawn(map).join()).toContain('t1')
  })
})

describe('taps', () => {
  const box: [[number, number], [number, number]] = [[0, 0], [1, 1]]
  const hit = (properties: object) => ({ properties, geometry: { type: 'Point', coordinates: [-73.78, 40.64] } })
  it('opens unnamed amenities and gates, with where they are', () => {
    const { map } = setup()
    const m = map as unknown as MapboxMap
    map.hits = [hit({ type: 'restrooms', floor_id: 't2' })]
    expect(indoorPlaceAt(m, box)).toEqual({ title: 'Restroom', subtitle: '', latitude: 40.64, longitude: -73.78, indoor: true })
    describeIndoorPlaces(m, (p) => `Level ${String(p.floor_id).slice(1)}`)
    expect(indoorPlaceAt(m, box)?.subtitle).toBe('Level 2')
    map.hits = [hit({ class: 'other' }), hit({ shape_type: 'gate', name: 'B22' })]
    expect(indoorPlaceAt(m, box)?.title).toBe('Gate B22')
    map.hits = []
    expect(indoorPlaceAt(m, box)).toBeNull()
  })
})
