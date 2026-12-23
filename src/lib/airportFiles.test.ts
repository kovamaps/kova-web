// The files the app ships (public/indoor), as scripts/build-nyc-airports.ts wrote them.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DIRECTORY_AIRPORTS, airportRows, directoryGroups, terminalsIn, type AirportData } from './airportDirectory'
import { DIRECTORY_ORDER, metresBetween } from './mapboxIndoor'
import { BUNDLED_VENUES } from './venues'

const EXPECTED: Record<string, { terminals: string[]; gates: number; places: number }> = {
  JFK: { terminals: ['Terminal 1', 'Terminal 4', 'Terminal 5', 'Terminal 8'], gates: 100, places: 330 },
  LGA: { terminals: ['Terminal A', 'Terminal B', 'Terminal C'], gates: 60, places: 180 },
  EWR: { terminals: ['Terminal A', 'Terminal B', 'Terminal C'], gates: 90, places: 270 },
}

describe.each([...DIRECTORY_AIRPORTS])('%s', (code) => {
  const data = JSON.parse(readFileSync(new URL(`../../public/indoor/${code.toLowerCase()}.json`, import.meta.url), 'utf8')) as AirportData
  const rows = airportRows(data, [])

  it('covers every open terminal', () => {
    expect(data.airport).toBe(code)
    expect(data.license).toContain('ODbL')
    expect(Number.isNaN(Date.parse(data.osmBase))).toBe(false)
    expect(terminalsIn(rows)).toEqual(expect.arrayContaining(EXPECTED[code].terminals))
    expect(data.places.length).toBeGreaterThanOrEqual(EXPECTED[code].places)
    expect(data.places.filter((p) => p.category === 'gates').length).toBeGreaterThanOrEqual(EXPECTED[code].gates)
  })
  it('has well-formed rows, near the airport, in terminals that are outlined', () => {
    const venue = BUNDLED_VENUES.find((v) => v.shortName === code)!
    const outlined = new Set(data.outlines.map((o) => o.terminal))
    expect(new Set(data.places.map((p) => p.id)).size).toBe(data.places.length)
    for (const p of data.places) {
      expect(p.name).toBe(p.name.trim().replace(/\s+/g, ' '))
      expect(p.name).not.toBe('')
      expect(DIRECTORY_ORDER).toContain(p.category)
      expect(metresBetween(p, venue)).toBeLessThan(venue.radius + 700)
      if (p.terminal) expect(outlined).toContain(p.terminal)
      // Inside the venue, so its Browse button is there when the row is shown.
      if (p.terminal) expect(metresBetween(p, venue)).toBeLessThan(venue.radius * 1.3)
      for (const f of p.floors ?? []) expect(Number.isInteger(f) && f !== 0 && f > -5 && f < 10).toBe(true)
    }
  })
  it('answers what travellers look for', () => {
    const found = (query: string) => directoryGroups(rows, { query }).flatMap((g) => g.items)
    for (const q of ['coffee', 'restroom', 'gate', 'parking']) expect(found(q).length).toBeGreaterThan(0)
  })
})
