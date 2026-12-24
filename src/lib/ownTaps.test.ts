import type { Map as MapboxMap } from 'mapbox-gl'
import { expect, it } from 'vitest'
import { handleOwnTap, onOwnTap, ownTapAt } from './ownTaps'

it('asks the overlay registered last first, passes on what one declines, and forgets one taken away', () => {
  const hits: Record<string, unknown[]> = { a: [{}], b: [{}] }
  const map = { getLayer: (id: string) => id in hits, queryRenderedFeatures: (_: unknown, { layers }: { layers: string[] }) => hits[layers[0]] } as unknown as MapboxMap
  const asked: string[] = []
  const say = (id: string, take: boolean) => () => { asked.push(id); return take }
  const box: [[number, number], [number, number]] = [[0, 0], [1, 1]]
  expect(handleOwnTap(map, box)).toBe(false)
  onOwnTap(map, 'a', say('a', true))
  const off = onOwnTap(map, 'b', say('b', false))
  onOwnTap(map, 'gone', say('gone', true))
  expect([handleOwnTap(map, box), asked]).toEqual([true, ['b', 'a']])
  hits.a = []
  expect([handleOwnTap(map, box), ownTapAt(map, box)]).toEqual([false, true])
  off()
  expect(ownTapAt(map, box)).toBe(false)
})
