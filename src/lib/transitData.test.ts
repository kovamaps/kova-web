// Every published city, checked by rule: what a person looking at 74 maps would have to catch by eye.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { busFeatures, type BusCity } from './busRoutes'
import { decodePolyline } from './polyline'
import { COLOUR_SOURCES, KNOWN, OFFICIAL, PLAIN, plainName } from './transitBuild'
import type { CityEntry, TransitCity } from './transitCities'

const read = <T,>(f: string) => JSON.parse(readFileSync(`public/${f}.json`, 'utf8')) as T
const { cities } = read<{ cities: CityEntry[] }>('transit/index')
const load = new Map(cities.map((c) => [c.id, read<TransitCity>(`transit/${c.id}`)]))
const MODES = ['metro', 'light_rail', 'monorail', 'tram', 'rail', 'ferry']
const HEX = /^#[0-9a-f]{6}$/
const metres = (a: number[], b: number[]) => Math.hypot((a[1] - b[1]) * 111_320, (a[0] - b[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180))
/** From a point to the nearest spot on the straight stretch between two others. */
const metresToStretch = (p: number[], a: number[], b: number[]) => {
  const k = Math.cos((p[1] * Math.PI) / 180), dx = (b[0] - a[0]) * k, dy = b[1] - a[1], x = (p[0] - a[0]) * k, y = p[1] - a[1]
  const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(x - t * dx, y - t * dy) * 111_320
}
const kb = (f: string) => statSync(`public/${f}`).size / 1024

/** Ships to another country or for days at sea, tours, and long-distance trains: written here apart from the
 *  build's own list, so that a slip in that one shows. */
const STRAY = /澳門|澳门|macau|珠海|深圳|廣州|广州|中山港|中山客|高明|虎門|grimaldi|bale[aà]ria|twin city|clipper vacations|victoria clipper|viking line|silja|tallink|dfds|stena|pelni|小笠原|東海汽船|canal (tour|cruise)|kanalbolag|european route|amtrak|eurostar|thalys|frecciarossa|flixtrain|nightjet|shinkansen|新幹線/i
const UNOPENED = /\b(proposed|construction|proyectad[oa]|under planning)\b|en construcci[oó]n|^JRL$/i

it('there are 74 cities, each with its own file and bus file, and no file without a city', () => {
  const files = [...cities.map((c) => `${c.id}.json`), 'index.json'].sort()
  expect(cities).toHaveLength(74)
  expect(new Set(cities.map((c) => c.id)).size).toBe(74)
  expect(readdirSync('public/transit').sort()).toEqual(files)
  expect(readdirSync('public/buses').filter((f) => f !== 'index.json').sort()).toEqual(files.filter((f) => f !== 'index.json'))
})

describe.each(cities.map((c) => [c.id, c] as const))('%s', (id, { box: [s, w, n, e] }) => {
  const c = load.get(id)!
  const near = ([x, y]: number[], margin: number) => x >= w - margin && x <= e + margin && y >= s - margin && y <= n + margin
  const lines = c.lines.map((l) => ({ ...l, at: decodePolyline(l.path) as [number, number][] }))

  it('has lines that are lines, inside its box', () => {
    expect([s < n, w < e, c.id]).toEqual([true, true, id])
    expect(Date.parse(c.osmBase)).toBeGreaterThan(Date.parse('2026-12-01'))
    expect(lines.length).toBeGreaterThan(0)
    const bad = lines.filter((l) => l.at.length < 2 || !l.at.flat().every(Number.isFinite) || !l.at.every((p) => near(p, 0.03)) || metres(l.at[0], l.at[1]) === 0)
    expect(bad.map((l) => l.refs)).toEqual([])
    // Track goes on; a hole of 40 km in it is two lines joined by mistake.
    expect(lines.filter((l) => l.mode !== 'ferry' && l.at.some((p, i) => i > 0 && metres(p, l.at[i - 1]) > 40_000)).map((l) => l.refs)).toEqual([])
    for (const l of lines) { expect(MODES).toContain(l.mode); expect([l.rank, l.of].every(Number.isInteger) && l.rank >= 0 && l.rank < l.of, l.refs.join()).toBe(true) }
  })
  it('names its services and stations, and every station stands by a line', () => {
    expect(c.stations.length).toBeGreaterThan(5)
    // At least half the drawn length has a service or a network to its name.
    const length = (list: typeof lines) => list.reduce((sum, l) => sum + l.at.reduce((d, p, i) => d + (i ? metres(p, l.at[i - 1]) : 0), 0), 0)
    expect(length(lines.filter((l) => l.refs.length || l.network)) / length(lines)).toBeGreaterThan(0.5)
    expect(lines.flatMap((l) => l.refs).filter((r) => !r.trim() || /;|=>/.test(r))).toEqual([])
    const bad = c.stations.filter((x) => !x.name.trim() || !near([x.lon, x.lat], 0.03) || !x.lines.length || !MODES.includes(x.mode))
    expect(bad.map((x) => x.name)).toEqual([])
    // Not one more than 500 m from the nearest track or crossing, whichever stretch of it that is.
    const lost = c.stations.filter((x) => !lines.some((l) => l.at.some((p, i) => i > 0 && metresToStretch([x.lon, x.lat], l.at[i - 1], p) <= 500)))
    expect(lost.map((x) => x.name)).toEqual([])
  })
  it('has colours that are colours, and says whose each is', () => {
    const used = new Set([...c.lines.map((l) => l.colour), ...c.stations.flatMap((x) => x.lines.map((l) => l[1]))])
    expect([...used].filter((x) => !HEX.test(x) || x === '#ffffff')).toEqual([])
    expect(Object.keys(c.colours).sort()).toEqual([...used].sort())
    for (const [colour, whose] of Object.entries(c.colours)) {
      expect(whose.length, colour).toBeGreaterThan(0)
      for (const x of whose) expect(COLOUR_SOURCES).toContain(x)
      // One we made up is never passed off as somebody's, and one said to be known is in the tables.
      if (whose.includes('plain')) expect(Object.values(PLAIN)).toContain(colour)
      if (whose.includes('wikidata')) expect(KNOWN.filter((k) => k[4] === 'wikidata').map((k) => k[3].toLowerCase())).toContain(colour)
    }
  })
  it('has no ships abroad, tours, long-distance trains or lines not yet open', () => {
    const said = [...c.lines.flatMap((l) => [l.network, ...l.refs]), ...c.stations.flatMap((x) => [...x.networks, ...x.lines.map((l) => l[0])])]
    // One train by its number, as mainland China's sleepers are.
    expect(c.lines.filter((l) => l.mode === 'rail').flatMap((l) => l.refs).filter((r) => /^[A-Z]?\d{4,}$/.test(r))).toEqual([])
    expect([...new Set(said)].filter((x) => STRAY.test(x) || UNOPENED.test(x))).toEqual([])
  })
  it('draws each station once, without its platform\'s number', () => {
    expect(c.stations.map((x) => x.name).filter((x) => /(platform|voie|v[ií]a|gleis|track)\s*\d+[a-z]?\)?$/i.test(x))).toEqual([])
    const named = new Map<string, typeof c.stations>()
    for (const x of c.stations) named.set(plainName(x.name), [...(named.get(plainName(x.name)) ?? []), x])
    const twice = [...named.values()].flatMap((list) => list.flatMap((a, i) => list.slice(i + 1).filter((b) => metres([a.lon, a.lat], [b.lon, b.lat]) < 150).map(() => a.name)))
    // The MTA has two Rector Streets back to back, with no way between them but the street.
    expect(twice).toEqual(id === 'newyork' ? ['Rector St'] : [])
  })
  it('has bus routes that are its own, along its streets', () => {
    const b = read<BusCity>(`buses/${id}`)
    expect(b.id).toBe(id)
    expect(Date.parse(b.osmBase)).toBeGreaterThan(Date.parse('2026-12-01'))
    expect(b.routes.length).toBeGreaterThan(20)
    expect(b.routes.filter((r) => typeof r !== 'string' || !r.trim() || r !== r.trim() || r.includes(';'))).toEqual([])
    // Every stretch names routes the file has, each once, and every route runs somewhere.
    expect(b.lines.filter(([on]) => !on.length || new Set(on).size !== on.length || !on.every((i) => Number.isInteger(i) && i >= 0 && i < b.routes.length))).toEqual([])
    expect(new Set(b.lines.flatMap(([on]) => on)).size).toBe(b.routes.length)
    const at = b.lines.map(([, path]) => decodePolyline(path) as [number, number][])
    expect(at.filter((l) => l.length < 2 || !l.every((p) => p.every(Number.isFinite) && near(p, 0.001)))).toEqual([])
    // A straight run of 15 km is no street, and a city's buses go hundreds of kilometres and all over it.
    let km = 0
    for (const l of at) for (let i = 1; i < l.length; i++) { const d = metres(l[i - 1], l[i]); km += d / 1000; if (d > 15_000) expect.fail(`${Math.round(d)} m in one step`) }
    expect(km).toBeGreaterThan(400)
    const span = (k: 0 | 1) => { const all = at.flatMap((l) => l.map((p) => p[k])); return all.reduce((m, v) => Math.max(m, v), -Infinity) - all.reduce((m, v) => Math.min(m, v), Infinity) }
    expect(Math.min(span(0) / (e - w), span(1) / (n - s))).toBeGreaterThan(0.5)
    // The two sides of a short stretch can simplify to one line, but a city isn't drawn twice.
    expect(new Set(b.lines.map(([on, path]) => `${on}|${path}`)).size / b.lines.length).toBeGreaterThan(0.95)
    // What the map draws: every stretch with a label.
    expect(busFeatures(b).filter((f) => !f.properties!.label)).toEqual([])
  })
  it('is no bigger than a phone should fetch', () => {
    expect(kb(`transit/${id}.json`)).toBeLessThan(350)
    expect(kb(`buses/${id}.json`)).toBeLessThan(800)
  })
})

it('all cities together stay small enough to ship', () => {
  const total = (dir: string) => readdirSync(`public/${dir}`).reduce((sum, f) => sum + kb(`${dir}/${f}`), 0) / 1024
  expect(total('transit')).toBeLessThan(6)
  expect(total('buses')).toBeLessThan(16)
})

// Routes anybody there would look for, each where it runs: a file of another city's, or an old one, hasn't them.
it.each([
  ['newyork', 'M15', 40.7736, -73.9517], ['london', '38', 51.5226, -0.1093], ['paris', '38', 48.8465, 2.3402],
  ['chicago', '22', 41.9254, -87.6407], ['calgary', '3', 51.0709, -114.0626], ['milan', '61', 45.4664, 9.1976],
] as const)('%s\'s %s runs where it should', (id, ref, lat, lon) => {
  const b = read<BusCity>(`buses/${id}`)
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180), ky = 111_320
  const far = Math.min(...b.lines.filter(([on]) => on.some((i) => b.routes[i] === ref)).flatMap(([, path]) => {
    const line = (decodePolyline(path) as [number, number][]).map(([x, y]) => [(x - lon) * kx, (y - lat) * ky])
    return line.slice(1).map((q, i) => { const p = line[i], dx = q[0] - p[0], dy = q[1] - p[1], t = Math.max(0, Math.min(1, -(p[0] * dx + p[1] * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] + t * dx, p[1] + t * dy) })
  }))
  expect(far).toBeLessThan(200)
})

describe('operators\' own colours', () => {
  const trams = (id: string, network: RegExp) => load.get(id)!.lines.filter((l) => l.mode === 'tram' && network.test(l.network))
  it('Milan\'s trams wear ATM\'s blue, Helsinki\'s HSL\'s green', () => {
    expect([...new Set(trams('milan', /STIBM|ATM/).map((l) => l.colour))]).toEqual(['#00abe4'])
    expect(load.get('milan')!.colours['#00abe4']).toEqual(['operator'])
    expect(load.get('helsinki')!.colours['#00985f']).toContain('operator')
  })
  it('New Orleans\' streetcars wear those of RTA\'s GTFS, on their lines and at their stations', () => {
    const own = OFFICIAL.RTA, c = load.get('neworleans')!
    const worn = [...c.lines.flatMap((l) => l.refs.map((r) => [r, l.colour])), ...c.stations.flatMap((x) => x.lines)].filter(([r]) => own[r])
    expect([...new Set(worn.map(([r]) => r))].sort()).toEqual(Object.keys(own).sort())
    expect(worn.filter(([r, colour]) => colour !== own[r].toLowerCase())).toEqual([])
  })
  it('Amsterdam\'s wear those of GVB\'s map, every line of it', () => {
    const own = OFFICIAL['Stadsvervoer Amsterdam'], list = trams('amsterdam', /^Stadsvervoer Amsterdam$/)
    expect([...new Set(list.flatMap((l) => l.refs))].sort((a, b) => Number(a) - Number(b))).toEqual(Object.keys(own))
    for (const l of list) for (const ref of l.refs) expect(l.colour, ref).toBe(own[ref].toLowerCase())
  })
  it('Boston\'s trains and ferries, and those of four more cities, wear their operators\'', () => {
    const has = (id: string, colour: string) => load.get(id)!.lines.some((l) => l.colour === colour)
    expect(([['boston', '#80276c'], ['boston', '#008eaa'], ['lisbon', '#fbba00'], ['copenhagen', '#1a4f6c'], ['vancouver', '#746661'], ['chicago', '#e9f602']] as const).filter(([id, colour]) => !has(id, colour))).toEqual([])
  })
})
