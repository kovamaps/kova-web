import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('./supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'user-session' } } }) } } }))
import { BUNDLED_VENUES, VENUE_PAGE, contentRangeTotal, isIndoorAmenity, loadVenues, mergeVenues, parseVenueRows, storedVenues, venueKeeping, type Venue } from './venues'
const row = { short_name: 'NEW', name: 'New Airport', latitude: 28.4, longitude: -81.3, radius_m: 2000, kind: 'airport' }
const storage = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) })
afterEach(() => { vi.unstubAllGlobals() })

describe('live venue cache', () => {
  it('rejects null coordinates instead of inventing a venue at 0,0', () => {
    expect(parseVenueRows([{ ...row, latitude: null }, { ...row, longitude: null }, { ...row, radius_m: false }, { ...row, radius_m: Infinity }])).toEqual([])
  })
  it('refreshes remote entries, uses the signed-in token, and clears stale remote rows on empty success', async () => {
    vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) })
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify([row]))).mockResolvedValueOnce(new Response('[]'))
    vi.stubGlobal('fetch', fetcher)
    expect((await loadVenues(true)).some(v => v.shortName === 'NEW')).toBe(true)
    expect(fetcher.mock.calls[0][1].headers.Authorization).toBe('Bearer user-session')
    expect(await loadVenues(true)).toEqual(BUNDLED_VENUES)
    expect(storedVenues()).toEqual(BUNDLED_VENUES)
  })
  const ls = () => vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) })
  const page = (rows: unknown[], range: string) => new Response(JSON.stringify(rows), { headers: { 'Content-Range': range } })
  const named = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ ...row, short_name: `${prefix}${i}` }))
  it('parses the Content-Range total', () => {
    expect(contentRangeTotal('0-999/2345')).toBe(2345)
    expect(contentRangeTotal('0-9/*')).toBeNull()
    expect(contentRangeTotal(null)).toBeNull()
  })
  it('reads past the row cap until the exact total, even when the server cap is smaller than a page', async () => {
    ls()
    const fetcher = vi.fn()
      .mockResolvedValueOnce(page(named(100, 'A'), '0-99/201'))
      .mockResolvedValueOnce(page(named(100, 'B'), '100-199/201'))
      .mockResolvedValueOnce(page([{ ...row, short_name: 'LAST' }], '200-200/201'))
    vi.stubGlobal('fetch', fetcher)
    const list = await loadVenues(true)
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls[1][1].headers.Range).toBe(`100-${100 + VENUE_PAGE - 1}`)
    expect(fetcher.mock.calls[0][1].headers.Prefer).toBe('count=exact')
    expect(list.some((v) => v.shortName === 'LAST')).toBe(true)
  })
  it('keeps the last complete list when a later page fails or comes back short', async () => {
    ls()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(page([{ ...row, short_name: 'GOOD' }], '0-0/1')))
    await loadVenues(true)
    const cached = storage.get('kova.venues.v1')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(page(named(10, 'P'), '0-9/20')).mockResolvedValueOnce(new Response('oops', { status: 500 })))
    const afterFail = await loadVenues(true)
    expect(afterFail.some((v) => v.shortName === 'GOOD')).toBe(true)
    expect(afterFail.some((v) => v.shortName === 'P0')).toBe(false)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(page(named(10, 'Q'), '0-9/20')).mockResolvedValueOnce(page([], '*/20')))
    const afterShort = await loadVenues(true)
    expect(afterShort.some((v) => v.shortName === 'Q0')).toBe(false)
    expect(storage.get('kova.venues.v1')).toBe(cached)
  })
})

describe('the venue on screen', () => {
  const JFK = BUNDLED_VENUES.find((v) => v.shortName === 'JFK')!
  const m = 1 / 111_320
  const north = (metres: number) => ({ latitude: JFK.latitude + metres * m, longitude: JFK.longitude })
  it('stays until 1.3 radii away, unless a smaller venue inside is reached', () => {
    const edge = north(JFK.radius * 1.2)
    expect(venueKeeping(null, edge, [JFK])).toBeNull()
    expect(venueKeeping(JFK, edge, [JFK])).toBe(JFK)
    expect(venueKeeping(JFK, north(JFK.radius * 1.4), [JFK])).toBeNull()
    const inner: Venue = { ...JFK, shortName: 'TWA', radius: 100 }
    expect(venueKeeping(JFK, JFK, [JFK, inner])).toBe(inner)
  })
  it('is not shrunk or moved by an older table row, but takes its name', () => {
    const merged = mergeVenues([{ ...JFK, name: 'Kennedy', radius: 500, latitude: JFK.latitude + 100 * m }]).find((v) => v.shortName === 'JFK')
    expect(merged).toEqual({ ...JFK, name: 'Kennedy' })
    const elsewhere = { ...JFK, latitude: 10 }
    expect(mergeVenues([elsewhere]).find((v) => v.shortName === 'JFK')).toEqual(elsewhere)
  })
})

describe('places with no business to look up', () => {
  const JFK = BUNDLED_VENUES.find((v) => v.shortName === 'JFK')!
  const amenity = (title: string, more = {}) => isIndoorAmenity({ title, latitude: JFK.latitude, longitude: JFK.longitude, ...more }, BUNDLED_VENUES)
  it('are an airport\'s gates, restrooms, lifts and stairs', () => {
    for (const title of ['Restroom', 'Stairs', 'Gate 7', 'Gate B22', 'Gate B18A', 'Gate A1/A2', 'Gate 31 A,B,C,D', 'ATM', 'AED', 'Carousel 12', 'Oversize Baggage', 'Baggage Claim Area', 'Security', "Women's Restroom", 'Delta Air Lines Check-In', 'Check-In Aisle H', 'JetBlue Airways Baggage Service Office', 'Wheelchair Lift', 'PPE Vending Machine', 'Parents on the Go Vending Machine', 'Uber', 'Taxi', 'Prayer Room', 'Lost & Found', 'Red Parking', 'Delta Assistance Center', 'United Customer Service', 'SWISS Check-In (1)']) expect(amenity(title), title).toBe(true)
    for (const title of ['Gate City Bank', 'Elevator Bar', 'Hudson', 'Security Bank', 'Information Desk Café', 'Carousel Toys', 'Hotel Check-In', 'Taxi Bistro', 'Bank of America']) expect(amenity(title, { indoor: true }), title).toBe(false)
  })
  it('are what the plan says they are, whatever the name', () => {
    expect(amenity('Observation Deck', { facility: true })).toBe(true)
    expect(amenity('Security', { facility: false })).toBe(false)
  })
  it('include every cash machine the directories list, by an old link or favourite with only its name', () => {
    for (const code of ['jfk', 'lga', 'ewr']) {
      const { places } = JSON.parse(readFileSync(`public/indoor/${code}.json`, 'utf8')) as { places: { name: string; kind?: string; latitude: number; longitude: number }[] }
      for (const p of places.filter((x) => x.kind === 'atm' || x.kind === 'dog_toilet')) expect(isIndoorAmenity({ title: p.name, latitude: p.latitude, longitude: p.longitude }, BUNDLED_VENUES), `${code} ${p.name}`).toBe(true)
    }
    // A branch in Jackson Heights, inside the airport's radius, is a bank.
    expect(isIndoorAmenity({ title: 'Bank of America', latitude: 40.7625, longitude: -73.8715 }, BUNDLED_VENUES)).toBe(false)
  })
  it('do not include one of the same name in town, unless the plan opened it', () => {
    expect(amenity('Elevator', { latitude: 40.75, longitude: -73.99 })).toBe(false)
    expect(amenity('Elevator', { latitude: 40.75, longitude: -73.99, indoor: true })).toBe(true)
  })
})
