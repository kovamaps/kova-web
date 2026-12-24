// Stations, malls and stadiums Kova's own nightly plans (kovamaps.com/indoor) don't cover: a snapshot
// of what OpenStreetMap has inside them, in public/venues/, built by scripts/build-venue-plans.ts.
import { toFeatures } from './indoor'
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

/** Tower's venues with these, except where Tower has the same place. */
export const withWorld = (venues: Venue[], world: Venue[]): Venue[] =>
  world.length ? [...venues, ...world.filter((w) => !venues.some((v) => v.kind === w.kind && metresBetween(v, w) < Math.min(v.radius, w.radius)))] : venues

const plans = new Map<string, Promise<GeoJSON.Feature[] | null>>()
/** A venue's plan, or null when it has none here or it didn't load. */
export function worldPlan(venue: Venue | null): Promise<GeoJSON.Feature[] | null> {
  const id = (venue as WorldVenue | null)?.id
  if (!id) return Promise.resolve(null)
  let plan = plans.get(id)
  if (!plan) {
    plan = fetch(`${BASE}/${id}.json`, { signal: AbortSignal.timeout(15_000) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => toFeatures(j.elements))
      .catch(() => { plans.delete(id); return null })
    plans.set(id, plan)
  }
  return plan
}
