// Stations, malls and stadiums Kova's own nightly plans (kovamaps.com/indoor) don't cover, and Penn
// Station, whose platforms, tracks and entrances those leave out: a snapshot of what OpenStreetMap has,
// in public/venues/, built by scripts/build-venue-plans.ts.
import { toFeatures, type LoadedCell } from './indoor'
import { metresBetween } from './mapboxIndoor'
import type { Venue } from './venues'

const BASE = '/venues'
export interface WorldVenue extends Venue { id: string }

let index: Promise<WorldVenue[]> | null = null
/** The list of them; empty while it can't be had, and asked for again next time. */
export function worldVenues(): Promise<WorldVenue[]> {
  index ??= fetch(`${BASE}/index.json`, { signal: AbortSignal.timeout(15_000) })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j) => (Array.isArray(j?.venues) ? (j.venues as WorldVenue[]) : []))
    .catch(() => { index = null; return [] })
  return index
}

const same = (v: Venue, w: Venue) => v.kind === w.kind && metresBetween(v, w) < Math.min(v.radius, w.radius)
/** Tower's venues with these. Where Tower has the same place its row stands, with our snapshot's id. */
export const withWorld = (venues: Venue[], world: WorldVenue[]): Venue[] =>
  world.length ? [...venues.map((v) => { const w = world.find((x) => same(v, x)); return w ? { ...v, id: w.id } : v }), ...world.filter((w) => !venues.some((v) => same(v, w)))] : venues

const plans = new Map<string, Promise<LoadedCell | null>>()
/** A venue's snapshot, as one more cell to merge with the nightly ones; null when it has none here or
 *  it didn't load. */
export function worldPlan(venue: Venue | null): Promise<LoadedCell | null> {
  const id = (venue as WorldVenue | null)?.id
  if (!id) return Promise.resolve(null)
  let plan = plans.get(id)
  if (!plan) {
    plan = fetch(`${BASE}/${id}.json`, { signal: AbortSignal.timeout(15_000) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => ({ cell: { row: 0, col: 0 }, base: String(j.osmBase ?? ''), features: toFeatures(j.elements) }))
      .catch(() => { plans.delete(id); return null })
    plans.set(id, plan)
  }
  return plan
}
