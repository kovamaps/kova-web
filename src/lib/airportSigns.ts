// What a terminal's floors are called. Mapbox's tiles name each floor on its own, so one building can
// list "4, 3, M, 2, 1" and its basement "-1". Here a whole building is read together and named one way.

/** Floors whose name in Apple Maps isn't the tiles' at all (seen there, December 2026). */
const SIGNS: Record<string, Record<string, string>> = {
  'LGA Terminal B': { 2: 'AL' }, // arrivals and gates
}
/** Airports whose every terminal goes by "L1, L2". */
const PREFIX: Record<string, string> = { EWR: 'L' }

/** Airports whose own map calls the tiles' "M" just that. Newark's lists Terminal C as Level 1, Level 2,
 *  Mezzanine (Departures), Level 3 and the AirTrain (December 2026). */
const MEZZANINE = new Set(['EWR'])
const namedMezzanine = (building: string | undefined) => MEZZANINE.has(building?.split(' ')[0] ?? '')

const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined)

/** The name for the floor the tiles call `name` in a building ("LGA Terminal B"), if it differs and
 *  can be told without the building's other floors. */
export function signedFloor(building: string | undefined, name: string): string | undefined {
  if (!building) return undefined
  const sign = own(own(SIGNS, building) ?? {}, name)
  if (sign) return sign
  const prefix = own(PREFIX, building.split(' ')[0])
  return prefix && /^\d/.test(name) ? prefix + name : undefined
}

/** Every floor of a building by the name its button gets, from the tiles' names, lowest first:
 *  - a bare "M" is the mezzanine over the floor below it: "2M", unless the airport calls it only that;
 *  - where some floors say "L2" and others "3", all say L;
 *  - "-1" is "B1", except where the building has a floor 0, whose basements are signed "-1".
 *  Names that would clash keep the tiles'. */
export function floorLabels(building: string | undefined, names: string[]): Map<string, string> {
  const zero = names.some((n) => /^L?0$/i.test(n))
  const lettered = names.some((n) => /^L\d/.test(n)) && names.some((n) => /^\d+$/.test(n))
  const out = new Map<string, string>()
  names.forEach((name, i) => {
    const plain = (n: string) => signedFloor(building, n) ?? (lettered && /^\d+$/.test(n) ? `L${n}` : n)
    const below = names[i - 1], basement = /^L?-(\d+)$/.exec(name)
    if (name === 'M' && namedMezzanine(building)) out.set(name, 'M')
    else if (name === 'M' && below && /^L?\d+$/.test(below)) out.set(name, `${/^L/.test(plain(below)) ? 'L' : ''}${below.replace(/^L/, '')}M`)
    else if (basement && !zero) out.set(name, `B${basement[1]}`)
    else out.set(name, plain(name))
  })
  return new Set(out.values()).size === out.size ? out : new Map(names.map((n) => [n, n]))
}

/** "Level 2M" for the button's "L2M": the L is the word. "M" alone is "Mezzanine". */
export const levelText = (label: string) => label === 'M' ? 'Mezzanine' : `Level ${label.replace(/^L(?=\d)/, '')}`

/** A mapped place's signs with ours for its terminal: what `level:ref` says stands, unless that too
 *  is only the tiles' name for the floor. */
export function withSigns(building: string, floors: number[] | undefined, signs: Record<string, string> | undefined): Record<string, string> | undefined {
  const ours = (floors ?? []).flatMap((f) => {
    const said = signs?.[f] ?? String(f), below = String(Math.floor(f))
    // "M" on 2.5 is the mezzanine over 2, by the name floorLabels gives it.
    const sign = said === 'M' && !namedMezzanine(building) && f > 1 && !Number.isInteger(f) ? `${signedFloor(building, below) ?? below}M` : signedFloor(building, said)
    return sign ? [[f, sign] as const] : []
  })
  return ours.length ? { ...signs, ...Object.fromEntries(ours) } : signs
}
