import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('mapbox-gl', () => ({ default: { Popup: class { remove() {} } } }))
vi.mock('../lib/ownTaps', () => ({ onOwnTap: () => () => {} }))
vi.mock('../lib/mapStyle', () => ({
  addBelowLabels: (map: { addLayer: (l: unknown) => void }, layer: unknown) => map.addLayer(layer),
  setOwnStations: () => {}, streetsSource: () => 'streets',
}))

type Layer = { id: string; filter?: unknown }
/** A map over Boston and New York at a zoom with lines and no bus routes. */
function fakeMap() {
  const layers = new Map<string, Layer>(), sources = new Map<string, { setData: () => void }>(), on = new Map<string, Set<() => void>>()
  return {
    layers,
    fire: (type: string) => on.get(type)?.forEach((f) => f()),
    getStyle: () => ({}), getZoom: () => 9, hasImage: () => true,
    getBounds: () => ({ getSouth: () => 40, getNorth: () => 43, getWest: () => -75, getEast: () => -70 }),
    getSource: (id: string) => sources.get(id), addSource: (id: string) => sources.set(id, { setData: () => {} }), removeSource: (id: string) => sources.delete(id),
    getLayer: (id: string) => layers.get(id), addLayer: (l: Layer) => layers.set(l.id, { ...l }), removeLayer: (id: string) => layers.delete(id),
    setFilter: (id: string, filter: unknown) => { layers.get(id)!.filter = filter },
    on: (type: string, f: () => void) => { if (!on.has(type)) on.set(type, new Set()); on.get(type)!.add(f) },
    off: (type: string, f: () => void) => on.get(type)?.delete(f),
  }
}
const cities = [{ id: 'newyork', name: 'New York', box: [40.4, -74.4, 41, -73.6] }, { id: 'boston', name: 'Boston', box: [42.2, -71.3, 42.5, -70.9] }]
const line = (mode: string) => ({ colour: '#112233', mode, refs: [], network: '', rank: 0, of: 1, path: '_p~iF~ps|U_ulLnnqC' })
/** What each address answers: null is a failure. */
let answers: Record<string, unknown>, asked: string[]

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
  asked = []
  answers = { index: { cities }, newyork: { id: 'newyork', lines: [line('metro'), line('ferry')], stations: [] }, boston: { id: 'boston', lines: [line('metro')], stations: [] } }
  vi.stubGlobal('fetch', async (url: string) => {
    const id = /(\w+)\.json$/.exec(url)![1]
    asked.push(id)
    return { ok: !!answers[id], status: answers[id] ? 200 : 503, json: async () => answers[id] }
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const attach = async () => {
  const { attachCityTransit } = await import('./TransitLayer'), map = fakeMap()
  const detach = attachCityTransit(map as never, false, () => undefined)
  await vi.advanceTimersByTimeAsync(0)
  return { map, detach }
}
const count = (id: string) => asked.filter((x) => x === id).length
/** Whether a layer drawn from the tiles keeps out of a city, by its western edge in the filter. */
const keepsOut = (map: ReturnType<typeof fakeMap>, layer: string, city: number) => JSON.stringify(map.layers.get(layer)!.filter).includes(String(cities[city].box[1]))

describe('the Transit layer when an answer fails', () => {
  it('asks for the list of cities again however much the map moves meanwhile', async () => {
    answers.index = null
    const { map, detach } = await attach()
    expect([count('index'), map.layers.has('kova-rails')]).toEqual([1, true])
    answers.index = { cities }
    for (let s = 0; s < 40; s += 5) { map.fire('moveend'); await vi.advanceTimersByTimeAsync(5000) }
    expect([count('index'), count('newyork'), count('boston')]).toEqual([2, 1, 1])
    expect(keepsOut(map, 'kova-rails', 0)).toBe(true)
    detach()
  })
  it('stops asking once it is switched off', async () => {
    answers.index = null
    const { detach } = await attach()
    detach()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(count('index')).toBe(1)
  })
  it('leaves the tiles\' own rails, ferries and stations in a city until its file arrives', async () => {
    answers.newyork = null
    const { map, detach } = await attach()
    for (const layer of ['kova-rails', 'kova-ferries', 'kova-world-stations']) expect(keepsOut(map, layer, 0), layer).toBe(false)
    expect(keepsOut(map, 'kova-rails', 1)).toBe(true)
    answers.newyork = { id: 'newyork', lines: [line('metro'), line('ferry')], stations: [] }
    await vi.advanceTimersByTimeAsync(32_000)
    for (const layer of ['kova-rails', 'kova-ferries', 'kova-world-stations']) expect(keepsOut(map, layer, 0), layer).toBe(true)
    detach()
  })
  it('leaves the tiles\' ferries in a city whose file has none', async () => {
    const { map, detach } = await attach()
    expect([keepsOut(map, 'kova-rails', 1), keepsOut(map, 'kova-ferries', 1), keepsOut(map, 'kova-ferries', 0)]).toEqual([true, false, true])
    detach()
  })
})
