// Which shapes of a floor two terminals share to draw when only one of them is on it. Mapbox's tiles give a
// shape its floor and not its building, so it goes by the walls it stands in.
import { inRing } from './airportDirectory'
import type { PartFloor } from './mapboxIndoor'

/** A building's walls, cut at tile edges: one ring a part. */
export interface BuildingRing { id: string; ring: [number, number][] }
/** The shapes and labels to draw of each floor shown in part, by `id`. `spanning` are those that run
 *  from a building on the floor into one that isn't. */
export interface FloorShapes { kept: Record<string, string[]>; spanning: string[] }
export const ALL_SHAPES: FloorShapes = { kept: {}, spanning: [] }

interface Shape { properties: Record<string, unknown> | null; geometry: GeoJSON.Geometry }
type XY = [number, number]

const LINES = 7
/** Points inside a polygon, each with how much of it it stands for: the middles of its runs on a few level lines. */
function samples(rings: GeoJSON.Position[][]): { at: XY; weight: number }[] {
  const ys = rings[0].map((p) => p[1]), low = Math.min(...ys), step = (Math.max(...ys) - low) / LINES
  const out: { at: XY; weight: number }[] = []
  for (let k = 0; k < LINES; k++) {
    const y = low + (k + 0.5) * step, xs: number[] = []
    for (const r of rings) for (let i = 1; i < r.length; i++) {
      const [a, b] = [r[i - 1], r[i]]
      if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]))
    }
    xs.sort((p, q) => p - q)
    // A long hall runs through several buildings on one line.
    for (let i = 1; i < xs.length; i += 2) for (let n = 0; n < LINES; n++) {
      out.push({ at: [xs[i - 1] + ((n + 0.5) / LINES) * (xs[i] - xs[i - 1]), y], weight: ((xs[i] - xs[i - 1]) * step) / LINES })
    }
  }
  return out
}
/** Less of a shape than this over a wall is how the walls were drawn. */
const SLIVER = 0.05

/** `shapes` are the plan's and the labels' in the loaded tiles, in as many pieces as tiles cut them. */
export function shapesOf(parts: PartFloor[], shapes: Shape[], walls: BuildingRing[]): FloorShapes {
  if (!parts.length) return ALL_SHAPES
  const byFloor = new Map(parts.map((p) => [p.id, { on: walls.filter((w) => p.on.includes(w.id)), off: walls.filter((w) => p.off.includes(w.id)) }]))
  const stands = ([longitude, latitude]: XY, among: BuildingRing[]) => among.some((w) => inRing({ latitude, longitude }, w.ring))
  const found = new Map<string, { floor: string; off: number; all: number }>()
  for (const { properties: p, geometry: g } of shapes) {
    const floor = byFloor.get(String(p?.floor_id))
    if (!floor || typeof p?.id !== 'string') continue
    const points = g.type === 'Point' ? [{ at: g.coordinates as XY, weight: 1 }] : g.type === 'Polygon' ? samples(g.coordinates) : g.type === 'MultiPolygon' ? g.coordinates.flatMap(samples) : []
    const sum = found.get(p.id) ?? { floor: String(p.floor_id), off: 0, all: 0 }
    for (const { at, weight } of points) {
      sum.all += weight
      // Where walls overlap, the building that is on this floor has it; outside them all nothing else is drawn.
      if (stands(at, floor.off) && !stands(at, floor.on)) sum.off += weight
    }
    found.set(p.id, sum)
  }
  const kept: Record<string, string[]> = Object.fromEntries(parts.map((p) => [p.id, []])), spanning: string[] = []
  for (const [id, { floor, off, all }] of found) {
    if (off > all * (1 - SLIVER) || !all) continue
    kept[floor].push(id)
    if (off > all * SLIVER) spanning.push(id)
  }
  for (const ids of Object.values(kept)) ids.sort()
  return { kept, spanning: spanning.sort() }
}
