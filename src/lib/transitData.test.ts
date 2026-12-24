// Every published city, checked by rule: what a person looking at 74 maps would have to catch by eye.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decodePolyline } from './polyline'
import { COLOUR_SOURCES, KNOWN, OFFICIAL, PLAIN, plainName } from './transitBuild'
import type { CityEntry, TransitCity } from './transitCities'

const read = <T,>(f: string) => JSON.parse(readFileSync(`public/${f}.json`, 'utf8')) as T
const { cities } = read<{ cities: CityEntry[] }>('transit/index')
const load = new Map(cities.map((c) => [c.id, read<TransitCity>(`transit/${c.id}`)]))
const MODES = ['metro', 'light_rail', 'monorail', 'tram', 'rail', 'ferry']
const HEX = /^#[0-9a-f]{6}$/
const metres = (a: number[], b: number[]) => Math.hypot((a[1] - b[1]) * 111_320, (a[0] - b[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180))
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
    const cells = new Set(lines.flatMap((l) => l.at.flatMap((p, i) => {
      const from = l.at[Math.max(0, i - 1)], steps = Math.max(1, Math.ceil(metres(from, p) / 300))
      return Array.from({ length: steps + 1 }, (_, k) => [from[0] + ((p[0] - from[0]) * k) / steps, from[1] + ((p[1] - from[1]) * k) / steps]).map(([x, y]) => `${Math.floor(x * 200)},${Math.floor(y * 200)}`)
    })))
    const lost = c.stations.filter((x) => ![-1, 0, 1].some((i) => [-1, 0, 1].some((j) => cells.has(`${Math.floor(x.lon * 200) + i},${Math.floor(x.lat * 200) + j}`))))
    expect(lost.length / c.stations.length, lost.map((x) => x.name).join()).toBeLessThan(0.03)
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

describe('operators\' own colours', () => {
  const trams = (id: string, network: RegExp) => load.get(id)!.lines.filter((l) => l.mode === 'tram' && network.test(l.network))
  it('Milan\'s trams wear ATM\'s blue, Helsinki\'s HSL\'s green', () => {
    expect([...new Set(trams('milan', /STIBM|ATM/).map((l) => l.colour))]).toEqual(['#00abe4'])
    expect(load.get('milan')!.colours['#00abe4']).toEqual(['operator'])
    expect(load.get('helsinki')!.colours['#00985f']).toContain('operator')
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
