import { describe, expect, it } from 'vitest'
import { withFloors, type FloorRule } from './venueFloors'

const ring = (x: number, w: number) => [[x, 0], [x + w, 0], [x + w, 1], [x, 1], [x, 0]].map(([lon, lat]) => ({ lat, lon }))
interface El { type: string; id: number; lat?: number; lon?: number; tags: Record<string, string>; geometry?: { lat: number; lon: number }[]; members?: { role: string; geometry: { lat: number; lon: number }[] }[] }
const hall = (level = '-1'): El => ({ type: 'relation', id: 1, tags: { level }, members: [{ role: 'outer', geometry: ring(0, 10) }, { role: 'inner', geometry: ring(4, 1) }] })
const lower: El = { type: 'way', id: 2, tags: { level: '-2' }, geometry: ring(8, 2) }
const shop = (id: number, lon: number, tags: Record<string, string> = {}): El => ({ type: 'node', id, lat: 0.5, lon, tags })
const rule: FloorRule = { level: '-1', in: { 'relation/1': '-1' }, notIn: { 'way/2': '-2' }, nodes: [10, 11, 12, 13, 14, 15], names: { 10: 'Krispy Kreme' }, why: '' }

describe('floors read from the area around a place', () => {
  it('are given only inside it, off its holes and off the floor below', () => {
    const { elements, dropped } = withFloors([hall(), lower, shop(10, 1, { name: 'Kripsy Kreme' }), shop(11, 4.5), shop(12, 9), shop(13, 20), shop(14, 2, { level: '0' }), shop(16, 1)], [rule])
    const level = (id: number) => elements.find((e) => e.id === id)!.tags.level
    expect(level(10)).toBe('-1')
    expect(elements.find((e) => e.id === 10)!.tags.name).toBe('Krispy Kreme')
    expect([11, 12, 13, 16].map(level)).toEqual([undefined, undefined, undefined, undefined])
    expect(level(14)).toBe('0')
    expect(dropped).toEqual(['node/11: not in relation/1', 'node/12: in way/2 too', 'node/13: not in relation/1', 'node/14: has a floor of its own now (0)', 'node/15: gone'])
  })
  it('go when the area changes floor or is gone', () => {
    for (const areas of [[hall('-2'), lower], [lower], [hall()]]) expect(withFloors([...areas, shop(10, 1)], [rule]).elements.at(-1)!.tags).toEqual({})
  })
})
