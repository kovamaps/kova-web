// Floors for places OpenStreetMap has without one, from scripts/venue-floors.json. Used only by
// scripts/build-venue-plans.ts; kept here so it is tested.
//
// A floor is only ever read from what is mapped around the place: it stands inside an area that has one
// (`in`), and outside the same building part's other floors (`notIn`). Both are looked up again on every
// build, so an area that moves, changes floor or goes takes the places' floors with it.
import { inRing } from './airportDirectory'

interface Point { lat: number; lon: number }
interface Element { type: string; id: number; lat?: number; lon?: number; tags?: Record<string, string>; geometry?: (Point | null)[]; members?: { role?: string; geometry?: (Point | null)[] }[] }
export interface FloorRule {
  level: string
  /** Areas ("relation/12080180") every one of the places must stand in, each still on the floor it gives. */
  in: Record<string, string>
  /** Areas none of them may stand in: the floors it could be taken for. Each must still be there. */
  notIn?: Record<string, string>
  nodes: number[]
  /** Names misspelt in the source, by node: only a brand's own spelling or a plain slip. */
  names?: Record<string, string>
  why: string
}

function within(p: Point, area: Element): boolean {
  const rings = [area.geometry, ...(area.members ?? []).map((m) => m.geometry)].flatMap((g) => (g ? [g.filter((q): q is Point => !!q)] : []))
  // Odd: inside an outer ring and not in a hole of it.
  return rings.filter((r) => inRing({ latitude: p.lat, longitude: p.lon }, r)).length % 2 === 1
}

/** The elements with the floors the rules give them, and why each place that got none didn't. */
export function withFloors<E extends Element>(elements: E[], rules: FloorRule[] = []): { elements: E[]; dropped: string[] } {
  const byId = new Map(elements.map((e) => [`${e.type}/${e.id}`, e])), dropped: string[] = [], given = new Map<number, Record<string, string>>()
  for (const rule of rules) {
    const areas = (of: Record<string, string> = {}) => Object.entries(of).map(([id, level]) => ({ id, level, area: byId.get(id) }))
    const wrong = [...areas(rule.in), ...areas(rule.notIn)].find((a) => a.area?.tags?.level !== a.level)
    for (const id of rule.nodes) {
      const e = byId.get(`node/${id}`)
      const why = !e ? 'gone' : e.tags?.level ? `has a floor of its own now (${e.tags.level})`
        : wrong ? `${wrong.id} is no longer on ${wrong.level}`
        : areas(rule.in).filter((a) => !within(e as Point, a.area!)).map((a) => `not in ${a.id}`)[0]
          ?? areas(rule.notIn).filter((a) => within(e as Point, a.area!)).map((a) => `in ${a.id} too`)[0]
      if (why) { dropped.push(`node/${id}: ${why}`); continue }
      const t = e!.tags ?? {}, name = rule.names?.[id] ?? t.name ?? (t.highway === 'elevator' ? t.description : undefined)
      // "Tracks 9/10": where a lift goes is the only name it has.
      given.set(id, { ...t, level: rule.level, ...(name ? { name } : {}) })
    }
  }
  return { elements: elements.map((e) => (e.type === 'node' && given.has(e.id) ? { ...e, tags: given.get(e.id)! } : e)), dropped }
}
