// @ts-expect-error Mapbox ships the validator without types
import { validate } from 'mapbox-gl/dist/style-spec/index.cjs'
import type { Map as MapboxMap } from 'mapbox-gl'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { toFeatures } from './indoor'
import { PLAN_CLIP, PLAN_NAMES, PLAN_NUMBERS, PLAN_STREETS, groundOf, groundOfPlan, syncPlanStreets } from './planStreets'
import { onLevel, openingLevel, planOf } from './venuePlan'
import type { WorldVenue } from './worldVenues'

const KX = 111_320 * Math.cos((40 * Math.PI) / 180), KY = 111_320
const at = (x: number, y: number) => [-74 + x / KX, 40 + y / KY]
const covers = (g: GeoJSON.FeatureCollection<GeoJSON.Polygon>, [x, y]: number[]) => g.features.filter(({ geometry: { coordinates: [r] } }) => x >= r[0][0] && x < r[2][0] && y >= r[0][1] && y < r[2][1]).length
const square = (d: number) => [at(-d, -d), at(d, -d), at(d, d), at(-d, d), at(-d, -d)]

describe('the ground a plan covers', () => {
  it('is its shapes with a margin, once, and not the street beyond', () => {
    const g = groundOf([square(100), square(60)])
    expect([covers(g, at(0, 0)), covers(g, at(95, -95)), covers(g, at(108, 0)), covers(g, at(140, 0))]).toEqual([1, 1, 1, 0])
    expect(g.features.length).toBeLessThan(20)
    expect(groundOf([]).features).toEqual([])
  })
  it('takes in shops that are only pins, but no entrance across the street and no track', () => {
    const feature = (kind: string, geometry: GeoJSON.Geometry): GeoJSON.Feature => ({ type: 'Feature', properties: { kind }, geometry })
    const g = groundOfPlan([feature('shop', { type: 'Point', coordinates: at(0, 0) }), feature('entrance', { type: 'Point', coordinates: at(200, 0) }), feature('track', { type: 'LineString', coordinates: [at(0, 0), at(900, 0)] })])
    expect([covers(g, at(0, 0)), covers(g, at(200, 0)), covers(g, at(600, 0))]).toEqual([1, 0, 0])
  })
  const { venues } = JSON.parse(readFileSync('public/venues/index.json', 'utf8')) as { venues: WorldVenue[] }
  it.each(venues.map((v) => [v.id, v] as const))('%s is covered wherever it has a place', (id, v) => {
    const plan = planOf(toFeatures(JSON.parse(readFileSync(`public/venues/${id}.json`, 'utf8')).elements), v)
    const floor = onLevel(plan, openingLevel(plan, v.kind)), g = groundOfPlan(floor)
    const open = floor.filter((f) => f.geometry.type === 'Point' && f.properties!.kind !== 'entrance' && !covers(g, (f.geometry as GeoJSON.Point).coordinates))
    expect(open.map((f) => f.properties!.name)).toEqual([])
    expect(g.features.length).toBeLessThan(600)
  })
})

/** A Standard map that keeps its layers in order. */
function standard() {
  type Layer = { id: string; paint?: Record<string, unknown> }
  const layers: Layer[] = [{ id: 'indoor-fill' }], sources: Record<string, unknown> = { composite: { type: 'vector', url: 'mapbox://mapbox.mapbox-streets-v8' } }
  const place = (l: Layer, before?: string) => { const i = before ? layers.findIndex((x) => x.id === before) : -1; layers.splice(i < 0 ? layers.length : i, 0, l) }
  const heard = new Map<string, Set<(e: object) => void>>(), frames = { asked: 0 }
  const fire = (type: string, e: object = {}) => { for (const f of [...(heard.get(type) ?? [])]) f(e) }
  const map = {
    on: (type: string, f: (e: object) => void) => { heard.set(type, (heard.get(type) ?? new Set()).add(f)) },
    once: (type: string, f: (e: object) => void) => { const g = (e: object) => { heard.get(type)!.delete(g); f(e) }; map.on(type, g) },
    triggerRepaint: () => { frames.asked++ },
    getStyle: () => ({ imports: [{}], sources, layers }), getSource: (id: string) => sources[id] && { ...(sources[id] as object), setData: (data: unknown) => { (sources[id] as { data: unknown }).data = data } },
    addSource: (id: string, s: unknown) => { sources[id] = s }, getLayer: (id: string) => layers.find((l) => l.id === id), addLayer: place,
    removeLayer: (id: string) => { layers.splice(layers.findIndex((l) => l.id === id), 1) },
    moveLayer: (id: string, before: string) => { const [l] = layers.splice(layers.findIndex((x) => x.id === id), 1); place(l, before) },
    setPaintProperty: (id: string, k: string, v: unknown) => { layers.find((l) => l.id === id)!.paint![k] = v },
  }
  return { layers, sources, fire, frames, map: map as unknown as MapboxMap }
}

describe('street names around a plan', () => {
  it('and house numbers are drawn under it with a clip over them, follow the theme, and go with it', () => {
    const { layers, sources, map } = standard(), ground = groundOf([square(50)])
    syncPlanStreets(map, ground, { over: 'indoor-fill', dark: false, satellite: false })
    expect(layers.map((l) => l.id)).toEqual([...PLAN_NAMES, PLAN_CLIP, 'indoor-fill'])
    const own = layers.filter((l) => l.id !== 'indoor-fill')
    expect(validate({ version: 8, glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf', sources, layers: own }).map((e: { message: string }) => e.message)).toEqual([])
    const ink = () => [PLAN_STREETS, PLAN_NUMBERS].map((id) => layers.find((l) => l.id === id)!.paint!['text-color'])
    const day = ink()
    syncPlanStreets(map, ground, { over: 'indoor-fill', dark: true, satellite: false })
    ink().forEach((x, i) => expect(x).not.toBe(day[i]))
    expect(layers).toHaveLength(PLAN_NAMES.length + 2)
    syncPlanStreets(map, null, { dark: true, satellite: false })
    expect(layers.map((l) => l.id)).toEqual(['indoor-fill'])
  })
  it('are placed once more after more of the plan has loaded, though the map is still', () => {
    const { map, fire, frames } = standard(), look = { over: 'indoor-fill', dark: true, satellite: false }
    syncPlanStreets(map, groundOf([square(50)]), look)
    syncPlanStreets(map, groundOf([square(90)]), look)
    fire('sourcedata', { sourceId: 'composite' }); fire('render')
    expect(frames.asked).toBe(0)
    // A tile each: the frame that takes them in, then one that places the names by them, and no more.
    fire('sourcedata', { sourceId: PLAN_CLIP }); fire('sourcedata', { sourceId: PLAN_CLIP })
    expect(frames.asked).toBe(0)
    fire('render'); fire('render')
    expect(frames.asked).toBe(1)
    fire('sourcedata', { sourceId: PLAN_CLIP }); fire('render')
    expect(frames.asked).toBe(2)
  })
})
