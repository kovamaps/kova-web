// What the signs in a terminal call its floors, where Mapbox's tiles say something else and
// OpenStreetMap has no `level:ref`: as Apple Maps' floor button has them (December 2026). Only floors
// seen there are listed; the others keep the tiles' names.
const SIGNS: Record<string, Record<string, string>> = {
  'LGA Terminal B': { 2: 'AL' }, // arrivals and gates
  'EWR Terminal C': { M: 'L2' }, // gates, between 2 and 3
}

/** The sign for the floor the tiles call `name` in a building ("LGA Terminal B"), if it differs. */
export const signedFloor = (building: string | undefined, name: string): string | undefined => {
  const signs = building && Object.hasOwn(SIGNS, building) ? SIGNS[building] : undefined
  return signs && Object.hasOwn(signs, name) ? signs[name] : undefined
}

/** A mapped place's signs with ours for its terminal: what `level:ref` says stands, unless that too
 *  is only the tiles' name for the floor. */
export function withSigns(building: string, floors: number[] | undefined, signs: Record<string, string> | undefined): Record<string, string> | undefined {
  const ours = (floors ?? []).flatMap((f) => { const sign = signedFloor(building, signs?.[f] ?? String(f)); return sign ? [[f, sign] as const] : [] })
  return ours.length ? { ...signs, ...Object.fromEntries(ours) } : signs
}
