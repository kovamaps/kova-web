// @ts-expect-error Mapbox ships the validator without types
import { expression, validate } from 'mapbox-gl/dist/style-spec/index.cjs'
import type { Map as MapboxMap } from 'mapbox-gl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AIRPORT_LAYERS, AirportLayers, INDOOR_TAP_LAYERS, PALETTE, TIERS, describeIndoorPlaces, indoorPlaceAt, tierFilter } from './indoorLayers'
import { FLOOR_FADE_MS } from './airportFloors'
import { shapesOf } from './floorShapes'
import { floorsShown, indoorKind, openingAtGates, type IndoorFloor } from './mapboxIndoor'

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
    getLayoutProperty: (id: string, k: string) => layers.get(id).layout?.[k],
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
    const style = { version: 8, glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf', sources: Object.fromEntries(map.sources), layers: [...map.layers.values()].map(({ slot: _, ...l }) => l) }
    expect(validate(style).map((e: { message: string }) => e.message)).toEqual([])
  })
  it('go back on once after a style reload', () => {
    const { map, l } = setup()
    l.install(true, ['t1'], true)
    expect(map.layers.size).toBe(AIRPORT_LAYERS.length)
  })
  it('add symbols by zoom: gates and wayfinding, shops, restrooms, services, connectors', () => {
    expect(Object.fromEntries(TIERS.map((t) => [t.id, t.minzoom]))).toEqual({ wayfinding: 15.9, shops: 16.3, restrooms: 16.6, services: 17.2, connectors: 17.5 })
    expect(TIERS.every((t) => t.dots <= t.minzoom)).toBe(true)
    expect(INDOOR_TAP_LAYERS.every((id) => AIRPORT_LAYERS.includes(id))).toBe(true)
  })
})

describe('a label\'s tier and badge', () => {
  const run = (e: unknown, properties: object, type: string) => {
    const made = expression.createExpression(e, { type, 'property-type': 'data-driven', expression: { interpolated: false, parameters: ['zoom', 'feature'] } })
    if (made.result !== 'success') throw new Error(JSON.stringify(made.value))
    return made.value.evaluate({ zoom: 18 }, { type: 1, properties })
  }
  const base = { floor_id: 't1' }
  it.each([
    [{ shape_type: 'area', class: 'security', type: 'security', name: 'Security' }, 'wayfinding'],
    [{ shape_type: 'area', class: 'security', type: 'security', name: 'SecurityZoneExit' }, null],
    [{ shape_type: 'occupant', class: 'travel', type: 'airport_lounges', name: 'Delta Sky Club' }, 'shops'],
    [{ shape_type: 'room', class: 'venue_services', type: 'restrooms' }, 'restrooms'],
    [{ shape_type: 'poi', class: 'connector', type: 'elevator', name: 'Elevator' }, 'connectors'],
    [{ shape_type: 'occupant', class: 'services', type: 'services', name: 'Smarte Carte' }, 'services'],
    [{ shape_type: 'area', class: 'pre_security', type: 'pre_security', name: 'x' }, null],
    [{ shape_type: 'floor', name: 'Level 1' }, null],
  ])('draws %j in %s', (p, tier) => {
    expect(TIERS.filter((t) => run(tierFilter(t.id, ['t1']), { ...base, ...p }, 'boolean')).map((t) => t.id)).toEqual(tier ? [tier] : [])
  })
  it('gives each label the badge of the kind the directory files it under', () => {
    const { map } = setup()
    const image = map.layers.get('kova-indoor-places-wayfinding').layout['icon-image']
    for (const p of [{ class: 'travel', type: 'ticketing', name: 'x' }, { class: 'travel', type: 'airport_lounges' }, { class: 'transportation', type: 'taxi_services' }, { shape_type: 'carousel', class: 'travel' }, { class: 'odd' }]) {
      expect(String(run(image, p, 'string'))).toBe(`kova-badge-${indoorKind(p)}`)
    }
  })
})

describe('Apple\'s look', () => {
  const night = () => { const s = setup(); s.l.install(true, ['t1'], true); return s }
  const evaluate = (e: unknown, properties: object, type: string) => expression.createExpression(e, { type, 'property-type': 'data-driven', expression: { interpolated: false, parameters: ['zoom', 'feature'] } }).value.evaluate({ zoom: 18 }, { type: 1, properties })
  it.each([
    [{ shape_type: 'room', class: 'venue_services', type: 'restrooms' }, '#776e96'],
    [{ shape_type: 'area', class: 'security', type: 'security', name: 'Security' }, '#a77b94'],
    [{ shape_type: 'area', class: 'security', type: 'security', name: 'SecurityZoneExit' }, '#8a97b2'],
    [{ shape_type: 'room', class: 'corridor', type: 'corridor' }, '#8a97b2'],
    [{ shape_type: 'occupant', class: 'travel', type: 'airport_lounges' }, '#5e6c88'],
    [{ shape_type: 'occupant', class: 'restaurants', type: 'coffee' }, '#5e6c88'],
    [{ shape_type: 'room', class: 'inaccessible', type: 'inaccessible' }, '#4b5465'],
  ])('fills %j with %s at night', (p, hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    const c = evaluate(plans(night().map)[0].paint['fill-color'], p, 'color')
    expect([c.r, c.g, c.b].map((v: number) => Math.round(v * 255))).toEqual([r, g, b])
  })
  it('lays a checkpoint over the concourse it stands in', () => {
    const order = plans(night().map)[0].layout['fill-sort-key']
    const at = (p: object) => evaluate(order, p, 'number')
    expect(at({ shape_type: 'area', class: 'security' })).toBeGreaterThan(at({ shape_type: 'room', class: 'corridor' }))
    expect(at({ shape_type: 'area', class: 'security' })).toBeLessThan(at({ shape_type: 'occupant', class: 'retail' }))
  })
  it('names a checkpoint in full and gives bars, coffee and books their own glyph', () => {
    const layout = night().map.layers.get('kova-indoor-places-shops').layout
    expect(evaluate(layout['text-field'], { name: 'Security' }, 'string')).toBe('Security Checkpoint')
    const image = (p: object) => String(evaluate(layout['icon-image'], p, 'string'))
    expect(image({ class: 'restaurants', type: 'coffee' })).toBe('kova-badge-coffee')
    expect(image({ class: 'restaurants', type: 'wine' })).toBe('kova-badge-bar')
    expect(image({ class: 'retail', type: 'bookstores' })).toBe('kova-badge-books')
    expect(image({ class: 'venue_services', type: 'restrooms', name: "Women's Restroom" })).toBe('kova-badge-womens')
  })
  it('puts the navy apron down only at night, while a plan shows', () => {
    const { map, l } = night()
    const shown = () => map.layers.get('kova-indoor-apron').paint['fill-opacity'].at(-1)
    expect(map.layers.get('kova-indoor-apron').paint['fill-color']).toBe(PALETTE.dark.apron)
    expect(shown()).toBe(0)
    l.setApron(true)
    expect(shown()).toBe(1)
    l.install(false, ['t1'], true)
    expect(shown()).toBe(0)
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

describe('a floor two terminals share, with only one of them on it', () => {
  // A stands west of longitude 0, B east of it. Both have the ground floor; A is on its gates.
  const box = (w: number, e: number, s = 0, n = 10): GeoJSON.Polygon => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] })
  const walls = [{ id: 'A', ring: box(-10, 0).coordinates[0] as [number, number][] }, { id: 'B', ring: box(0, 10).coordinates[0] as [number, number][] }]
  const level = (id: string, structureIds: string[], zIndex: number, description: string, conflictedFloorIds: string[], isDefault = false): IndoorFloor => ({ id, name: String(zIndex), description, structureIds, zIndex, isDefault, connectedFloorIds: [], conflictedFloorIds })
  const both = [level('ground', ['A', 'B'], 0, 'Ground Floor', ['gates'], true), level('gates', ['A'], 1, 'Gates Level', ['ground'])]
  const shape = (id: string, floor_id: string, geometry: GeoJSON.Geometry, more: object = {}) => ({ properties: { id, floor_id, shape_type: 'room', class: 'retail', name: id, ...more }, geometry })
  const pin = (x: number): GeoJSON.Point => ({ type: 'Point', coordinates: [x, 5] })
  const rooms = [
    // Its wall is the wall between the two, and a hair over it.
    shape('ground in A', 'ground', box(-5, 0.01)), shape('ground in B', 'ground', box(0, 5)), shape('ground hall', 'ground', box(-8, 8, 4, 6), { class: 'corridor' }), shape('ground outside', 'ground', box(11, 12)),
    shape('gates in A', 'gates', box(-5, 0)), shape('gates hall', 'gates', box(-9, 0, 3, 7), { class: 'corridor' }),
  ]
  const labels = [shape('shop on ground in A', 'ground', pin(-3)), shape('shop on ground in B', 'ground', pin(3)), shape('shop on gates in A', 'gates', pin(-3)), shape('A1', 'gates', pin(-6), { shape_type: 'gate' }), shape('G1', 'ground', pin(-6), { shape_type: 'gate' }), shape('B1', 'ground', pin(6), { shape_type: 'gate' })]
  const evaluate = (e: unknown, f: { properties: object }, type: string) => {
    const made = expression.createExpression(e, { type, 'property-type': 'data-driven', expression: { interpolated: false, parameters: ['zoom', 'feature'] } })
    if (made.result !== 'success') throw new Error(JSON.stringify(made.value))
    return made.value.evaluate({ zoom: 18 }, { type: 1, properties: f.properties })
  }
  /** What the layers that aren't faded out draw, by layer. */
  const rendered = (map: ReturnType<typeof fakeMap>) => {
    const of = (ids: RegExp, features: typeof rooms) => [...new Set([...map.layers.values()].filter((l) => ids.test(l.id) && !(l.paint['fill-opacity'] ?? l.paint['line-opacity'])?.slice(-1).includes(0)).flatMap((l) => features.filter((f) => evaluate(l.filter, f, 'boolean')).map((f) => f.properties.id)))].sort()
    return { fills: of(/floorplan/, rooms), walls: of(/walls/, rooms), labels: of(/places|gates/, labels), dots: of(/dots/, labels) }
  }
  const alone = {
    fills: ['gates hall', 'gates in A', 'ground hall', 'ground in B', 'ground outside'], walls: ['gates hall', 'gates in A', 'ground in B', 'ground outside'],
    labels: ['A1', 'B1', 'shop on gates in A', 'shop on ground in B'], dots: ['shop on gates in A', 'shop on ground in B'],
  }
  const opened = openingAtGates(both), now = floorsShown(opened, [])
  const shapes = shapesOf(now.parts, [...rooms, ...labels], walls)

  it('draws each terminal on its own floor and neither on two', () => {
    const map = fakeMap(), l = new AirportLayers(map as unknown as MapboxMap)
    expect(now).toMatchObject({ visible: ['gates', 'ground'], parts: [{ id: 'ground', on: ['B'], off: ['A'] }] })
    l.install(false, now.visible, true, shapes)
    expect(rendered(map)).toEqual(alone)
    const style = { version: 8, glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf', sources: Object.fromEntries(map.sources), layers: [...map.layers.values()].map(({ slot: _, ...x }) => x) }
    expect(validate(style).map((e: { message: string }) => e.message)).toEqual([])
  })
  it('lays a hall both share under the floor of the terminal that is on another', () => {
    const map = fakeMap()
    new AirportLayers(map as unknown as MapboxMap).install(false, now.visible, true, shapes)
    const at = (id: string) => evaluate(plans(map)[0].layout['fill-sort-key'], rooms.find((r) => r.properties.id === id)!, 'number')
    for (const id of ['gates hall', 'gates in A', 'ground in B']) expect(at('ground hall'), id).toBeLessThan(at(id))
  })
  it('goes over to it when a floor is picked, takes in shapes as tiles load, and is whole again after', () => {
    const { map, l } = setup()
    const show = (picks: string[][], seen = [...rooms, ...labels]) => { const s = floorsShown(opened, picks); l.show(s.visible, both, shapesOf(s.parts, seen, walls)); vi.advanceTimersByTime(1000) }
    show([['ground']])
    expect(rendered(map).fills).toEqual(['ground hall', 'ground in A', 'ground in B', 'ground outside'])
    show([['gates'], ['ground']], rooms.slice(0, 2))
    expect(rendered(map).fills).toEqual(['gates hall', 'gates in A', 'ground in B'])
    show([['gates'], ['ground']])
    expect(rendered(map)).toEqual(alone)
    show([['ground'], ['gates']])
    expect(rendered(map).fills).toEqual(['ground hall', 'ground in A', 'ground in B', 'ground outside'])
    expect(map.layers.get('kova-indoor-floorplan-a').layout['fill-sort-key']).toBeDefined()
  })
  it('counts a shape cut by a tile\'s edge once, by all its pieces', () => {
    const cut = [shape('cut', 'ground', box(-6, -4)), shape('cut', 'ground', box(-4, -1)), shape('across', 'ground', box(-4, 0)), shape('across', 'ground', box(0, 4))]
    expect(shapesOf(now.parts, cut, walls)).toEqual({ kept: { ground: ['across'] }, spanning: ['across'] })
  })
})

describe('taps', () => {
  const box: [[number, number], [number, number]] = [[0, 0], [1, 1]]
  const hit = (properties: object) => ({ properties, geometry: { type: 'Point', coordinates: [-73.78, 40.64] } })
  it('opens unnamed amenities and gates, with where they are', () => {
    const { map } = setup()
    const m = map as unknown as MapboxMap
    map.hits = [hit({ type: 'restrooms', floor_id: 't2' })]
    expect(indoorPlaceAt(m, box)).toEqual({ title: 'Restroom', subtitle: '', latitude: 40.64, longitude: -73.78, indoor: true, facility: true })
    describeIndoorPlaces(m, (p) => `Level ${String(p.floor_id).slice(1)}`)
    expect(indoorPlaceAt(m, box)?.subtitle).toBe('Level 2')
    map.hits = [hit({ class: 'other' }), hit({ shape_type: 'gate', name: 'B22' })]
    expect(indoorPlaceAt(m, box)?.title).toBe('Gate B22')
    map.hits = []
    expect(indoorPlaceAt(m, box)).toBeNull()
  })
})

describe('the ground around the terminals', () => {
  const opacity = (map: ReturnType<typeof fakeMap>) => ['apron', 'buildings', 'roads'].map((n) => { const p = map.layers.get(`kova-indoor-${n}`).paint; return (p['fill-opacity'] ?? p['line-opacity']).at(-1) })
  it('has slate buildings under grey roads, both under the terminal, only at night and with a plan on screen', () => {
    const { map, l } = setup()
    const ids = [...map.layers.keys()]
    expect(ids.slice(0, 4)).toEqual(['kova-indoor-apron', 'kova-indoor-buildings', 'kova-indoor-roads', 'kova-indoor-structure'])
    expect(map.layers.get('kova-indoor-roads').paint['line-color']).toBe('#545556')
    l.setApron(true)
    expect(opacity(map)).toEqual([0, 0, 0])
    l.install(true, ['t1'], true)
    expect(opacity(map)).toEqual([1, 1, 1])
    l.setApron(false)
    expect(opacity(map)).toEqual([0, 0, 0])
  })
  it('is left out on classic styles', () => {
    expect(setup(false).map.layers.has('kova-indoor-roads')).toBe(false)
  })
})
