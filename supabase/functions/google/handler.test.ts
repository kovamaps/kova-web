import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHandler, type Config, type Reservation, type Store } from './handler'
import bustimeM15 from './fixtures/bustime-m15.json'
import busArrivalsM15 from './fixtures/bus-arrivals-m15.json'
import { CACHE_TTL_SECONDS, COST_MILLS, DETAIL_FIELDS, LIST_FIELDS, SEARCH_ID_FIELDS } from './policy'

// Offline: Google is a fake fetch and Postgres is an in-memory store. Nothing here hits a network.

// A mocked clock or console never leaks into the next test, even when an assertion fails.
afterEach(() => vi.restoreAllMocks())

const ANON = 'sb_publishable_test'
const ORIGIN = 'https://app.kovamaps.com'
const PLACE_ID = 'ChIJOwg_06VPwokRYv534QaPC8g'
const NEW_ID = 'ChIJnewIdAfterGoogleMovedIt'

function config(over: Partial<Config['limits']> = {}): Config {
  return { googleKey: 'g', anonKey: ANON, bundleId: 'b', origins: [ORIGIN], ipKey: 'test-secret', limits: { disabled: false, perIpPerMinute: 5, dailyBudgetMills: 1000, ipDailyBudgetMills: 1000, busUpstreamPerMinute: 100, busIpPerMinute: 100, ...over } }
}

class MemoryStore implements Store {
  ip = new Map<string, number>()
  daily = 0
  ipDaily = new Map<string, number>()
  cache = new Map<string, unknown>()
  puts: { route: string; body: unknown; ttl: number }[] = []
  failLimits = false
  async takeIp(hash: string, limit: number) {
    if (this.failLimits) throw new Error('db down')
    const n = (this.ip.get(hash) ?? 0) + 1
    this.ip.set(hash, n)
    return n <= limit
  }
  alerted = false
  day = '20261128'
  releases: string[] = []
  async reserveDaily(hash: string, mills: number, ipBudget: number, budget: number): Promise<Reservation> {
    if (this.failLimits) throw new Error('db down')
    const ip = this.ipDaily.get(hash) ?? 0
    if (ip + mills > ipBudget) return { verdict: 'ip', day: this.day }
    if (this.daily + mills > budget) return { verdict: 'daily', day: this.day }
    this.ipDaily.set(hash, ip + mills)
    this.daily += mills
    if (!this.alerted && this.daily * 2 >= budget) {
      this.alerted = true
      return { verdict: 'half', day: this.day }
    }
    return { verdict: 'ok', day: this.day }
  }
  checks = 0
  failBudgetCheck = false
  async budgetFits(hash: string, mills: number, ipBudget: number, budget: number) {
    if (this.failLimits || this.failBudgetCheck) throw new Error('db down')
    this.checks++
    if ((this.ipDaily.get(hash) ?? 0) + mills > ipBudget) return 'ip' as const
    if (this.daily + mills > budget) return 'daily' as const
    return 'ok' as const
  }
  async releaseDaily(hash: string, mills: number, day: string) {
    this.releases.push(day)
    this.ipDaily.set(hash, Math.max(0, (this.ipDaily.get(hash) ?? 0) - mills))
    this.daily = Math.max(0, this.daily - mills)
  }
  async cacheGet(key: string) { return this.cache.get(key) }
  async cachePut(key: string, route: string, body: unknown, ttl: number) {
    if (ttl <= 0) return
    this.puts.push({ route, body, ttl })
    this.cache.set(key, body)
  }
  async cacheDelete(key: string) { this.cache.delete(key) }
}

interface Call { url: string; mask: string | null }
function fakeGoogle(reply: (url: string) => { status?: number; body: unknown }) {
  const calls: Call[] = []
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, mask: new Headers(init?.headers).get('X-Goog-FieldMask') })
    const { status = 200, body } = reply(url)
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
  return { f, calls }
}

const details = (id: string) => ({ id, displayName: { text: 'Empire State Building' }, location: { latitude: 40.7484, longitude: -73.9857 } })
const standardGoogle = () => fakeGoogle((url) => {
  if (url.endsWith('places:searchText')) return { body: { places: [{ id: PLACE_ID }] } }
  if (url.includes('/places/') && url.includes('/media')) return { body: { photoUri: 'https://lh3.googleusercontent.com/p/x' } }
  if (url.includes(`/places/${PLACE_ID}`)) return { body: details(PLACE_ID) }
  if (url.endsWith('places:searchNearby')) return { body: { places: [] } }
  return { status: 404, body: {} }
})

function request(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://x.supabase.co/google${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { apikey: ANON, origin: ORIGIN, 'x-real-ip': '203.0.113.7', 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}
const search = (query = 'Empire State Building', headers?: Record<string, string>) =>
  request('/places/search', { query, near: { latitude: 40.7484, longitude: -73.9857 } }, headers)

describe('place lookup', () => {
  it('is an id-only Text Search, then one Details call with the detail mask', async () => {
    const store = new MemoryStore()
    const g = standardGoogle()
    const res = await createHandler({ config: config(), store, fetch: g.f })(search())
    expect(res.status).toBe(200)
    expect((await res.json()).places[0].id).toBe(PLACE_ID)
    expect(g.calls.map((c) => c.mask)).toEqual([SEARCH_ID_FIELDS, DETAIL_FIELDS])
    expect(store.daily).toBe(COST_MILLS.details) // the id search is free, Details is billed
    expect(store.puts).toEqual([{ route: 'search', body: { id: PLACE_ID }, ttl: CACHE_TTL_SECONDS.search }])
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=3600')
  })

  it('a cached id skips the search', async () => {
    const store = new MemoryStore()
    const g = standardGoogle()
    const handle = createHandler({ config: config(), store, fetch: g.f })
    await handle(search())
    await handle(search())
    expect(g.calls.filter((c) => c.url.endsWith('places:searchText'))).toHaveLength(1)
    expect(store.daily).toBe(2 * COST_MILLS.details)
  })

  it('no match is not cached and bills nothing', async () => {
    const store = new MemoryStore()
    const g = fakeGoogle(() => ({ body: {} }))
    const res = await createHandler({ config: config(), store, fetch: g.f })(search('nowhere at all'))
    expect(await res.json()).toEqual({ places: [] })
    expect(store.cache.size).toBe(0)
    expect(store.daily).toBe(0)
  })

  it('with the daily budget used up, a new query never reaches Text Search', async () => {
    const store = new MemoryStore()
    const g = standardGoogle()
    const handle = createHandler({ config: config({ dailyBudgetMills: COST_MILLS.details, perIpPerMinute: 100 }), store, fetch: g.f })
    expect((await handle(search())).status).toBe(200)
    const calls = g.calls.length
    expect((await handle(search('another place'))).status).toBe(429)
    expect((await handle(search('one more place'))).status).toBe(429)
    expect(g.calls).toHaveLength(calls)
  })

  it('nothing is held while Text Search runs; Details reserves on the day it is made', async () => {
    const store = new MemoryStore()
    const held: number[] = []
    const g = fakeGoogle((url) => {
      if (url.endsWith('places:searchText')) {
        held.push(store.daily)
        store.day = '20261129' // the search answers after UTC midnight
        return { body: { places: [{ id: PLACE_ID }] } }
      }
      return { body: details(PLACE_ID) }
    })
    const res = await createHandler({ config: config(), store, fetch: g.f })(search())
    expect(res.status).toBe(200)
    expect(held).toEqual([0])
    expect(store.daily).toBe(COST_MILLS.details)
    expect(store.checks).toBe(1) // a read-only check before the search
    expect(store.releases).toEqual([]) // nothing reserved, so nothing to give back
  })

  it('at the budget edge, the check reserves nothing, so a call made during the search still fits', async () => {
    const store = new MemoryStore()
    // Room for exactly one Details call: if the search held that while it ran, a photo (7 mills)
    // made meanwhile would not fit and would get a 429.
    const budget = COST_MILLS.details
    let photoDuringSearch = 0
    let handle: (r: Request) => Promise<Response>
    const g = fakeGoogle((url) => {
      if (url.endsWith('places:searchText')) return { body: {} } // finds nothing
      return { body: { photoUri: 'https://lh3.googleusercontent.com/p/x' } }
    })
    const searchFirst = (async (u: RequestInfo | URL, i?: RequestInit) => {
      if (String(u).endsWith('places:searchText')) photoDuringSearch = (await handle(request('/places/photo?name=places/abc/photos/def'))).status
      return g.f(u, i)
    }) as typeof fetch
    handle = createHandler({ config: config({ dailyBudgetMills: budget, ipDailyBudgetMills: budget, perIpPerMinute: 100 }), store, fetch: searchFirst })
    expect(await (await handle(search('no such place'))).json()).toEqual({ places: [] })
    expect(photoDuringSearch).toBe(302)
    expect(store.daily).toBe(COST_MILLS.photo) // the search spent nothing
  })

  it('a search that fails costs nothing and reserves nothing', async () => {
    const store = new MemoryStore()
    const g = fakeGoogle(() => ({ status: 500, body: { error: { status: 'INTERNAL' } } }))
    const res = await createHandler({ config: config(), store, fetch: g.f })(search())
    expect(res.status).toBe(500)
    expect(store.daily).toBe(0)
    expect(store.releases).toEqual([])
  })

  it('a budget check that fails (database down after the minute limit) refuses the search: 503, no Google call', async () => {
    const store = new MemoryStore()
    store.failBudgetCheck = true
    const g = standardGoogle()
    const res = await createHandler({ config: config(), store, fetch: g.f })(search())
    expect(res.status).toBe(503)
    expect(g.calls).toHaveLength(0)
    expect(store.ip.size).toBe(1) // got past the per-minute limit first
  })

  it('a pinned header that goes missing is logged once, not on every request', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const handle = createHandler({ config: { ...config(), ipHeader: 'cf-connecting-ip' }, store: new MemoryStore(), fetch: standardGoogle().f })
    for (let i = 0; i < 3; i++) expect((await handle(search('x', { 'x-real-ip': '192.0.2.1' }))).status).toBe(503)
    expect(error.mock.calls.filter(([m]) => String(m).includes('is missing'))).toHaveLength(1)
  })

  it('a search that exactly fits the budget goes ahead (one Details call)', async () => {
    const store = new MemoryStore()
    const g = standardGoogle()
    const res = await createHandler({ config: config({ dailyBudgetMills: COST_MILLS.details, ipDailyBudgetMills: COST_MILLS.details }), store, fetch: g.f })(search())
    expect(res.status).toBe(200)
    expect(g.calls.map((c) => c.mask)).toEqual([SEARCH_ID_FIELDS, DETAIL_FIELDS])
    expect(store.daily).toBe(COST_MILLS.details)
  })

  it('an unpinned production function logs the missing header once, not on every request', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const handle = createHandler({ config: { ...config(), requirePinnedIp: true, ipHeader: undefined }, store: new MemoryStore(), fetch: standardGoogle().f })
    for (let i = 0; i < 3; i++) expect((await handle(search())).status).toBe(503)
    expect(error.mock.calls.filter(([m]) => String(m).includes('GOOGLE_IP_HEADER is not set'))).toHaveLength(1)
  })

  it('a search is refused (429) once a Details call wouldn’t fit, before reaching Google', async () => {
    const store = new MemoryStore()
    const g = standardGoogle()
    const res = await createHandler({ config: config({ dailyBudgetMills: COST_MILLS.details - 1 }), store, fetch: g.f })(search())
    expect(res.status).toBe(429)
    expect(g.calls).toHaveLength(0)
  })

  it('a retired cached id is dropped and looked up again once', async () => {
    const store = new MemoryStore()
    let moved = false
    const g = fakeGoogle((url) => {
      if (url.endsWith('places:searchText')) return { body: { places: [{ id: moved ? NEW_ID : PLACE_ID }] } }
      if (url.includes(`/places/${PLACE_ID}`)) return moved ? { status: 404, body: { error: { status: 'NOT_FOUND' } } } : { body: details(PLACE_ID) }
      if (url.includes(`/places/${NEW_ID}`)) return { body: details(NEW_ID) }
      return { status: 404, body: {} }
    })
    const handle = createHandler({ config: config(), store, fetch: g.f })
    await handle(search())
    moved = true
    const res = await handle(search())
    expect((await res.json()).places[0].id).toBe(NEW_ID)
    expect([...store.cache.values()]).toEqual([{ id: NEW_ID }])
  })

  it('a search that still returns the dead id gives up after one Details call', async () => {
    const store = new MemoryStore()
    let dead = false
    const g = fakeGoogle((url) => {
      if (url.endsWith('places:searchText')) return { body: { places: [{ id: PLACE_ID }] } }
      if (url.includes(`/places/${PLACE_ID}`)) return dead ? { status: 404, body: {} } : { body: details(PLACE_ID) }
      return { status: 404, body: {} }
    })
    const handle = createHandler({ config: config(), store, fetch: g.f })
    await handle(search())
    dead = true
    const spent = store.daily
    const res = await handle(search())
    expect(await res.json()).toEqual({ places: [] })
    expect(store.daily - spent).toBe(0) // one Details call, not two, and Google doesn't bill the 404
    expect(g.calls.filter((c) => c.mask === DETAIL_FIELDS)).toHaveLength(2) // first view, then the 404 only
    expect(store.cache.size).toBe(0) // the dead id isn't put back
  })

  it('an unreadable Details reply is a 502 and caches nothing', async () => {
    const store = new MemoryStore()
    const g = fakeGoogle((url) => (url.endsWith('places:searchText') ? { body: { places: [{ id: PLACE_ID }] } } : { body: 'not a place' }))
    const res = await createHandler({ config: config(), store, fetch: g.f })(search())
    expect(res.status).toBe(502)
    expect(store.cache.size).toBe(0)
  })

  it('a 200 with the wrong shape is a no-store 502, not a cacheable empty result', async () => {
    const cases: [string, unknown, Request][] = [
      ['search: places not a list', { places: null }, search()],
      ['search: an entry without an id', { places: [{}] }, search()],
      ['list: a null entry', { places: [null] }, request('/places/list', { query: 'cafe' })],
      ['list: an entry with a bad id', { places: [{ id: '../x' }] }, request('/places/list', { query: 'cafe' })],
      ['nearby: a string entry', { places: ['x'] }, request('/places/nearby', { latitude: 40, longitude: -73, types: ['cafe'] })],
      ['transit: a null route', { routes: [null] }, request('/transit', { origin: { latitude: 40, longitude: -73 }, destination: { latitude: 41, longitude: -73 } })],
      ['list: places not a list', { places: { id: 'x' } }, request('/places/list', { query: 'cafe' })],
      ['nearby: places not a list', { places: 'none' }, request('/places/nearby', { latitude: 40, longitude: -73, types: ['cafe'] })],
      ['photo: bare https://', { photoUri: 'https://' }, request('/places/photo?name=places/abc/photos/def')],
      ['photo: not https', { photoUri: 'http://lh3.googleusercontent.com/p' }, request('/places/photo?name=places/abc/photos/def')],
      ['photo: credentials in URL', { photoUri: 'https://user:pw@evil.example/p' }, request('/places/photo?name=places/abc/photos/def')],
      ['transit: routes not a list', { routes: {} }, request('/transit', { origin: { latitude: 40, longitude: -73 }, destination: { latitude: 41, longitude: -73 } })],
    ]
    for (const [name, body, req] of cases) {
      const store = new MemoryStore()
      const f = (async () => new Response(JSON.stringify(body))) as typeof fetch
      const res = await createHandler({ config: config(), store, fetch: f })(req)
      expect(res.status, name).toBe(502)
      expect(res.headers.get('Cache-Control'), name).toBe('no-store')
      expect(store.cache.size, name).toBe(0)
    }
  })

  it('no results (Google leaves the list out) is still an ordinary empty result', async () => {
    const f = (async () => new Response('{}')) as typeof fetch
    const handle = createHandler({ config: config(), store: new MemoryStore(), fetch: f })
    const list = await handle(request('/places/list', { query: 'cafe' }))
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual({})
    expect(await (await handle(search())).json()).toEqual({ places: [] })
  })

  it('a 200 whose body can’t be read is a 502 nothing caches, and keeps its reservation', async () => {
    for (const route of ['search', 'list', 'nearby', 'photo'] as const) {
      const store = new MemoryStore()
      const f = (async (url: RequestInfo | URL) => (String(url).endsWith('places:searchText') && route === 'search'
        ? new Response(JSON.stringify({ places: [{ id: PLACE_ID }] }))
        : new Response('{"places": [', { status: 200 }))) as typeof fetch
      const handle = createHandler({ config: config(), store, fetch: f })
      const res = await handle(
        route === 'search' ? search()
          : route === 'list' ? request('/places/list', { query: 'cafe' })
            : route === 'nearby' ? request('/places/nearby', { latitude: 40, longitude: -73, types: ['cafe'] })
              : request('/places/photo?name=places/abc/photos/def'),
      )
      expect(res.status, route).toBe(502)
      expect(res.headers.get('Cache-Control'), route).toBe('no-store')
      expect(store.cache.size, route).toBe(0)
      expect(store.daily, route).toBeGreaterThan(0)
    }
  })

  it('an id is cached only once Details accepts it', async () => {
    const store = new MemoryStore()
    const g = fakeGoogle((url) => (url.endsWith('places:searchText') ? { body: { places: [{ id: PLACE_ID }] } } : { status: 404, body: {} }))
    await createHandler({ config: config(), store, fetch: g.f })(search())
    expect(store.cache.size).toBe(0)
  })

  it('bad requests are refused before any spend is reserved', async () => {
    const store = new MemoryStore()
    const g = standardGoogle()
    const handle = createHandler({ config: config({ perIpPerMinute: 100 }), store, fetch: g.f })
    const bad = [
      request('/places/search', { query: '  ' }),
      request('/places/search', 'not json'),
      request('/places/search', 'null'),
      request('/places/search', '[1,2]'),
      request('/places/search', { query: 'x'.repeat(301) }),
      request('/places/search', { query: 'cafe', near: { latitude: 999, longitude: 0 } }),
      request('/places/list', { query: 'cafe', center: { latitude: 'x', longitude: 0 } }),
      request('/places/nearby', { latitude: 'x' }),
      request('/places/nearby', { latitude: 91, longitude: 0, types: ['cafe'] }),
      request('/places/nearby', { latitude: 40, longitude: -73, types: [] }),
      request('/places/nearby', { latitude: 40, longitude: -73, types: [1] }),
      request('/places/nearby', { latitude: 40, longitude: -73, types: Array(11).fill('cafe') }),
      request('/transit', { origin: { latitude: 40, longitude: -73 }, destination: null }),
      request('/transit', { origin: { latitude: 40, longitude: -73 }, destination: { latitude: 41, longitude: -73 }, departureTime: 'soon' }),
      request('/transit', { origin: { latitude: 40, longitude: -73 }, destination: { latitude: 41, longitude: -73 }, departureTime: '2026-11-28' }),
      request('/places/photo?name=../../etc'),
      request('/places/photo?name=places/abc/photos/def/media%3FmaxWidthPx%3D4800'),
      request('/places/photo?name=places/abc/photos/def%26key%3Dx'),
      request('/places/photo?name=places/abc:searchText/photos/def'),
    ]
    for (const r of bad) expect((await handle(r)).status, r.url).toBe(400)
    expect(store.daily).toBe(0)
    expect(g.calls).toHaveLength(0)
  })

  it('photo URLs are built from validated segments', async () => {
    const g = standardGoogle()
    await createHandler({ config: config(), store: new MemoryStore(), fetch: g.f })(request('/places/photo?name=places/ChIJabc_-1/photos/AUc7t-xyz_9&maxWidth=400.7'))
    expect(g.calls[0].url).toBe('https://places.googleapis.com/v1/places/ChIJabc_-1/photos/AUc7t-xyz_9/media?maxWidthPx=401&skipHttpRedirect=true')
  })
})

describe('limits', () => {
  it('production refuses billed calls until GOOGLE_IP_HEADER is pinned, and works once it is', async () => {
    const g = standardGoogle()
    const unpinned = createHandler({ config: { ...config(), requirePinnedIp: true }, store: new MemoryStore(), fetch: g.f })
    expect((await unpinned(search())).status).toBe(503)
    expect((await unpinned(request('/places/photo?name=../../etc'))).status).toBe(400) // the free rollout probe still answers
    expect(g.calls).toHaveLength(0)
    const pinned = createHandler({ config: { ...config(), requirePinnedIp: true, ipHeader: 'x-real-ip' }, store: new MemoryStore(), fetch: g.f })
    expect((await pinned(search())).status).toBe(200)
  })

  it('the daily budget returns 429 until UTC midnight and stops calling Google', async () => {
    const store = new MemoryStore()
    const g = standardGoogle()
    const handle = createHandler({ config: config({ dailyBudgetMills: 2 * COST_MILLS.nearby, perIpPerMinute: 100 }), store, fetch: g.f })
    const responses = []
    for (let i = 0; i < 4; i++) responses.push(await handle(request('/places/nearby', { latitude: 40, longitude: -73, types: ['cafe'] })))
    expect(responses.map((r) => r.status)).toEqual([200, 200, 429, 429])
    expect(Number(responses[2].headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(Number(responses[2].headers.get('Retry-After'))).toBeLessThanOrEqual(86_400)
    expect(g.calls).toHaveLength(2)
  })

  it('one IP can spend only its daily share; others still get through', async () => {
    const store = new MemoryStore()
    const g = standardGoogle()
    const handle = createHandler({ config: config({ ipDailyBudgetMills: 3 * COST_MILLS.photo, dailyBudgetMills: 1000, perIpPerMinute: 100 }), store, fetch: g.f })
    const photo = (ip: string) => handle(request('/places/photo?name=places/abc/photos/def', undefined, { 'x-real-ip': ip }))
    const statuses = []
    for (let i = 0; i < 4; i++) statuses.push((await photo('203.0.113.50')).status)
    expect(statuses).toEqual([302, 302, 302, 429])
    expect((await photo('198.51.100.60')).status).toBe(302)
  })

  it('the per-IP limit returns 429; other IPs are unaffected', async () => {
    const store = new MemoryStore()
    const g = standardGoogle()
    const handle = createHandler({ config: config({ perIpPerMinute: 2 }), store, fetch: g.f })
    const statuses = []
    for (let i = 0; i < 3; i++) statuses.push((await handle(search())).status)
    expect(statuses).toEqual([200, 200, 429])
    expect((await handle(search('Empire State Building', { 'x-real-ip': '198.51.100.1' }))).status).toBe(200)
  })

  it('fails closed when the limits can’t be checked', async () => {
    const g = standardGoogle()
    const store = new MemoryStore()
    store.failLimits = true
    expect((await createHandler({ config: config(), store, fetch: g.f })(search())).status).toBe(503)
    expect((await createHandler({ config: config(), store: null, fetch: g.f })(search())).status).toBe(503)
    expect(g.calls).toHaveLength(0)
  })

  it('the kill switch turns Google routes off but not the cameras', async () => {
    const g = fakeGoogle(() => ({ body: [] }))
    const handle = createHandler({ config: config({ disabled: true }), store: new MemoryStore(), fetch: g.f })
    expect((await handle(search())).status).toBe(503)
    expect((await handle(request('/nyc/cameras'))).status).toBe(200)
    expect(g.calls.map((c) => c.url)).toEqual(['https://webcams.nyctmc.org/api/cameras'])
  })

  it('NYC cameras: validates coordinates before dedup, keeps numeric ids and string coordinates once', async () => {
    const img = 'https://webcams.nyctmc.org/x.jpg'
    const g = fakeGoogle(() => ({ body: [
      { id: 'a', latitude: 95, longitude: -73.9, isOnline: 'true', imageUrl: img },
      { id: 'a', latitude: 40.7, longitude: -73.9, isOnline: 'true', imageUrl: img },
      { id: 'a', latitude: 40.8, longitude: -73.9, isOnline: 'true', imageUrl: img },
      { id: 7, latitude: '40.6', longitude: '-74.0', isOnline: true, imageUrl: img },
      { id: 'z', latitude: 0, longitude: 0, isOnline: 'true', imageUrl: img },
      { id: 'w', latitude: 40.6, longitude: -200, isOnline: 'true', imageUrl: img },
    ] }))
    const res = await createHandler({ config: config(), store: new MemoryStore(), fetch: g.f })(request('/nyc/cameras'))
    const list = await res.json() as { id: string; latitude: number }[]
    expect(list.map((c) => [c.id, c.latitude])).toEqual([['a', 40.7], ['7', 40.6]])
  })

  it('refuses other origins and a missing key', async () => {
    const handle = createHandler({ config: config(), store: new MemoryStore(), fetch: standardGoogle().f })
    expect((await handle(search('x', { origin: 'http://localhost:5173' }))).status).toBe(403)
    expect((await handle(search('x', { apikey: 'wrong' }))).status).toBe(401)
  })
})

describe('spend Google doesn’t bill is given back', () => {
  it('on an error reply, to the day it was reserved on; a call that never answers keeps it', async () => {
    const store = new MemoryStore()
    let mode: 'error' | 'throw' | 'ok' = 'error'
    const f = (async () => {
      if (mode === 'throw') throw new Error('network down')
      // The reply arrives after UTC midnight: the refund must still go to the reservation's day.
      store.day = '20261129'
      return new Response(JSON.stringify(mode === 'ok' ? { places: [] } : { error: {} }), { status: mode === 'ok' ? 200 : 500 })
    }) as typeof fetch
    const handle = createHandler({ config: config({ perIpPerMinute: 100 }), store, fetch: f })
    const nearby = () => handle(request('/places/nearby', { latitude: 40, longitude: -73, types: ['cafe'] }))
    expect((await nearby()).status).toBe(500)
    expect(store.releases).toEqual(['20261128'])
    expect(store.daily).toBe(0)
    expect([...store.ipDaily.values()]).toEqual([0])
    mode = 'throw'
    expect((await nearby()).status).toBe(500)
    expect(store.daily).toBe(COST_MILLS.nearby) // outcome unknown: Google may have billed it
    expect(store.releases).toHaveLength(1)
  })

  it('a pinned IP header that is missing refuses (503) rather than pooling every caller', async () => {
    const g = standardGoogle()
    const handle = createHandler({ config: { ...config(), ipHeader: 'cf-connecting-ip' }, store: new MemoryStore(), fetch: g.f })
    expect((await handle(search('x', { 'x-real-ip': '192.0.2.1' }))).status).toBe(503)
    expect(g.calls).toHaveLength(0)
  })

  it('caller buckets are keyed with the secret, so they can’t be recomputed from an address', async () => {
    const tag = async (ipKey: string) => (await createHandler({ config: { ...config(), ipKey }, store: new MemoryStore(), fetch: standardGoogle().f })(search('x', { 'x-real-ip': '192.0.2.1' }))).headers.get('X-Kova-Ip-Bucket')
    const { sha256 } = await import('./policy')
    expect(await tag('one')).not.toBe(await tag('two'))
    expect(await tag('one')).not.toBe((await sha256('kova-google-rate:192.0.2.1')).slice(0, 12))
    expect((await createHandler({ config: { ...config(), ipKey: '' }, store: new MemoryStore(), fetch: standardGoogle().f })(search())).status).toBe(503)
  })

  it('the NYC camera list is fetched at most once a minute, once for requests that arrive together', async () => {
    const g = fakeGoogle(() => ({ body: [] }))
    const handle = createHandler({ config: config(), store: new MemoryStore(), fetch: g.f })
    const together = await Promise.all([1, 2, 3].map(() => handle(request('/nyc/cameras'))))
    expect(together.map((r) => r.status)).toEqual([200, 200, 200])
    expect((await handle(request('/nyc/cameras'))).status).toBe(200)
    expect(g.calls).toHaveLength(1)
  })

  it('a failed camera refresh serves the last list', async () => {
    let up = true
    const f = (async () => (up ? new Response(JSON.stringify([{ id: 'c1', isOnline: 'true', imageUrl: 'https://x/c1.jpg', latitude: 40.7, longitude: -74 }])) : new Response('', { status: 500 }))) as typeof fetch
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)
    const handle = createHandler({ config: config(), store: new MemoryStore(), fetch: f })
    expect((await (await handle(request('/nyc/cameras'))).json())).toHaveLength(1)
    up = false
    now.mockReturnValue(1_000_000 + 120_000)
    const stale = await handle(request('/nyc/cameras'))
    expect(stale.status).toBe(200)
    expect(await stale.json()).toHaveLength(1)
    // ...and backs off: the next 30 s are served from memory without waiting on NYC DOT.
    let calls = 0
    const counting = (async (...a: Parameters<typeof fetch>) => { calls++; return f(...a) }) as typeof fetch
    const handle2 = createHandler({ config: config(), store: new MemoryStore(), fetch: counting })
    up = true
    now.mockReturnValue(2_000_000)
    await handle2(request('/nyc/cameras'))
    up = false
    now.mockReturnValue(2_000_000 + 61_000)
    await handle2(request('/nyc/cameras')) // refresh fails, last list served
    now.mockReturnValue(2_000_000 + 61_000 + 20_000)
    expect((await handle2(request('/nyc/cameras'))).status).toBe(200)
    expect(calls).toBe(2) // no third fetch within 30 s of the failed one
    now.mockReturnValue(2_000_000 + 61_000 + 31_000)
    await handle2(request('/nyc/cameras'))
    expect(calls).toBe(3)
    now.mockRestore()
  })

  it('with no list yet and NYC DOT down, camera requests get a 502 at once for 30 s', async () => {
    let calls = 0
    const f = (async () => { calls++; return new Response('', { status: 503 }) }) as typeof fetch
    const now = vi.spyOn(Date, 'now').mockReturnValue(5_000_000)
    const handle = createHandler({ config: config(), store: new MemoryStore(), fetch: f })
    expect((await handle(request('/nyc/cameras'))).status).toBe(502)
    now.mockReturnValue(5_000_000 + 20_000)
    expect((await handle(request('/nyc/cameras'))).status).toBe(502)
    expect(calls).toBe(1) // answered without trying NYC DOT again
    now.mockReturnValue(5_000_000 + 31_000)
    await handle(request('/nyc/cameras'))
    expect(calls).toBe(2)
  })

  it('a camera list that isn’t a list is a 502 and isn’t kept', async () => {
    const g = fakeGoogle(() => ({ body: { cameras: [] } }))
    const handle = createHandler({ config: config(), store: new MemoryStore(), fetch: g.f })
    const res = await handle(request('/nyc/cameras'))
    expect(res.status).toBe(502)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect((await handle(request('/nyc/cameras'))).status).toBe(502)
    expect(g.calls).toHaveLength(1) // not kept, and the next try waits 30 s (see the test above)
  })

  it('every Google call has a timeout', async () => {
    const signals: (AbortSignal | null | undefined)[] = []
    const f = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal)
      return new Response(JSON.stringify({ places: [] }))
    }) as typeof fetch
    await createHandler({ config: config(), store: new MemoryStore(), fetch: f })(request('/places/nearby', { latitude: 40, longitude: -73, types: ['cafe'] }))
    expect(signals).toHaveLength(1)
    expect(signals[0]).toBeInstanceOf(AbortSignal)
  })

  it('tags each reply with the header and bucket used for the caller (no address)', async () => {
    const handle = createHandler({ config: config(), store: new MemoryStore(), fetch: standardGoogle().f })
    const a = await handle(search('x', { 'x-real-ip': '192.0.2.1' }))
    const b = await handle(search('x', { 'x-real-ip': '192.0.2.2' }))
    expect(a.headers.get('X-Kova-Ip-Source')).toBe('x-real-ip')
    expect(a.headers.get('X-Kova-Ip-Bucket')).toMatch(/^[0-9a-f]{12}$/)
    expect(a.headers.get('X-Kova-Ip-Bucket')).not.toBe(b.headers.get('X-Kova-Ip-Bucket'))
    expect([...a.headers.values()].join(' ')).not.toContain('192.0.2.1')
    const pinned = createHandler({ config: { ...config(), ipHeader: 'cf-connecting-ip' }, store: new MemoryStore(), fetch: standardGoogle().f })
    const c = await pinned(search('x', { 'cf-connecting-ip': '198.51.100.1', 'x-real-ip': '192.0.2.1' }))
    const d = await pinned(search('x', { 'cf-connecting-ip': '198.51.100.1', 'x-real-ip': '192.0.2.2' }))
    expect(c.headers.get('X-Kova-Ip-Source')).toBe('cf-connecting-ip')
    expect(c.headers.get('X-Kova-Ip-Bucket')).toBe(d.headers.get('X-Kova-Ip-Bucket'))
  })

  it('crossing half the daily budget logs an alert once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const handle = createHandler({ config: config({ dailyBudgetMills: 4 * COST_MILLS.photo, perIpPerMinute: 100 }), store: new MemoryStore(), fetch: standardGoogle().f })
    for (let i = 0; i < 4; i++) await handle(request('/places/photo?name=places/abc/photos/def'))
    expect(warn.mock.calls.filter(([m]) => String(m).startsWith('GOOGLE_SPEND_ALERT'))).toHaveLength(1)
    warn.mockRestore()
  })
})

describe('lists, shelves and photos', () => {
  it('lists and shelves use the Pro mask', async () => {
    const g = standardGoogle()
    const handle = createHandler({ config: config(), store: new MemoryStore(), fetch: g.f })
    await handle(request('/places/list', { query: 'coffee', center: { latitude: 40, longitude: -73 }, radius: 1000 }))
    await handle(request('/places/nearby', { latitude: 40, longitude: -73, types: ['cafe'] }))
    expect(g.calls.map((c) => c.mask)).toEqual([LIST_FIELDS, LIST_FIELDS])
  })

  it('a photo redirect may be kept by the browser only, and isn’t varied by Origin', async () => {
    const res = await createHandler({ config: config(), store: new MemoryStore(), fetch: standardGoogle().f })(request('/places/photo?name=places/abc/photos/def&maxWidth=400'))
    expect(res.status).toBe(302)
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=86400')
    // One cached redirect serves a CORS load and a plain retry alike, so a retry costs nothing.
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(res.headers.get('Vary')).toBeNull()
  })
})

describe('MTA Bus Time (POST /mta/bus-arrivals)', () => {
  const KEY = 'mta-secret'
  const M15 = { line: 'M15', stopId: 'MTA_401706', maxVisits: 4 }
  const ask = (body: unknown = M15, ip = '203.0.113.7') => request('/mta/bus-arrivals', body, { 'x-real-ip': ip })
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})
  const setup = (over: Partial<Config> = {}, reply: () => Response | Promise<Response> = () => Response.json(bustimeM15)) => {
    const urls: URL[] = []
    const store = new MemoryStore()
    const f = (async (input: RequestInfo | URL) => { urls.push(new URL(String(input))); return reply() }) as typeof fetch
    const handle = createHandler({ config: { ...config({ perIpPerMinute: 100 }), busTimeKey: KEY, ...over }, store, fetch: f })
    return { handle, urls, store }
  }

  it('answers with the buses and their positions, asking with the server’s key and spending no Google budget', async () => {
    const { handle, urls, store } = setup()
    const res = await handle(ask())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(busArrivalsM15)
    expect(urls.map((u) => u.origin + u.pathname)).toEqual(['https://bustime.mta.info/api/siri/stop-monitoring.json'])
    expect(Object.fromEntries(urls[0].searchParams)).toEqual({ key: KEY, version: '2', MonitoringRef: '401706', LineRef: 'MTA NYCT_M15', MaximumStopVisits: '4' })
    expect(store.daily).toBe(0)
  })

  it('shares one answer per stop and line for 30 s in all, the caller’s own cache included', async () => {
    let now = 1_800_000_000_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { handle, urls } = setup()
    const [first] = await Promise.all([handle(ask()), handle(ask())])
    expect(first.headers.get('Cache-Control')).toBe('private, max-age=30')
    now += 20_000
    expect((await handle(ask())).headers.get('Cache-Control')).toBe('private, max-age=10')
    expect(urls).toHaveLength(1)
    await handle(ask({ ...M15, stopId: '401708' }))
    await handle(ask({ ...M15, line: 'M15-SBS' }))
    expect(urls.map((u) => u.searchParams.get('LineRef'))).toEqual(['MTA NYCT_M15', 'MTA NYCT_M15', 'MTA NYCT_M15+'])
    now += 10_000
    await handle(ask())
    expect(urls).toHaveLength(4)
  })

  it('counts the age of an answer from when Bus Time was asked, and keeps a failure for 10 s only', async () => {
    quiet()
    let now = 1_800_000_000_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    let down = true
    const { handle, urls } = setup({}, () => { now += 5000; return down ? new Response('', { status: 500 }) : Response.json(bustimeM15) })
    expect((await handle(ask())).status).toBe(502)
    down = false
    now += 9_999
    const again = await handle(ask())
    expect([again.status, again.headers.get('Cache-Control'), await again.text()]).toEqual([502, 'no-store', '{"error":"bus times unavailable"}'])
    expect(urls).toHaveLength(1)
    now += 1
    expect((await handle(ask())).headers.get('Cache-Control')).toBe('private, max-age=25')
    expect(urls).toHaveLength(2)
  })

  it('keeps a failure per line, stop and maxVisits', async () => {
    quiet()
    vi.spyOn(performance, 'now').mockReturnValue(1_800_000_000_000)
    const { handle, urls } = setup({}, () => new Response('', { status: 500 }))
    const asks = [M15, { ...M15, stopId: '401708' }, { ...M15, line: 'M15+' }, { ...M15, maxVisits: 5 }]
    for (const body of [...asks, ...asks]) expect((await handle(ask(body))).status).toBe(502)
    expect(urls).toHaveLength(4)
  })

  it('logs the status and the kind of a failure, and nothing else', async () => {
    const error = quiet()
    const secret = `https://bustime.mta.info/?key=${KEY}`
    const brokenBody = (e: Error) => new Response(new ReadableStream({ start: (c) => c.error(e) }))
    const cases: [() => Response, string][] = [
      [() => new Response(secret, { status: 403, statusText: KEY }), 'http, status 403'],
      [() => { throw new TypeError(secret) }, 'network, status none'],
      [() => { throw new DOMException(secret, 'TimeoutError') }, 'timeout, status none'],
      [() => brokenBody(new DOMException(secret, 'TimeoutError')), 'timeout, status 200'],
      [() => new Response(secret), 'unreadable, status 200'],
      [() => Response.json({ error: secret }), 'not-siri, status 200'],
      [() => Response.json({ Siri: { ServiceDelivery: { ResponseTimestamp: KEY } } }), 'quoted-key, status 200'],
    ]
    for (const [reply, line] of cases) {
      error.mockClear()
      await setup({}, reply).handle(ask())
      expect(error.mock.calls).toEqual([[`google: Bus Time failed: ${line}`]])
    }
  })

  it('never shows the MTA key in a reply or a log', async () => {
    const logs = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    const replies: (() => Response | Promise<Response>)[] = [
      () => Response.json(bustimeM15),
      () => { throw new Error(`fetch failed: https://bustime.mta.info/?key=${KEY}`) },
      () => new Response(`<html>key=${KEY}</html>`),
      () => new Response(`bad key ${KEY}`, { status: 403 }),
      () => new Response(null, { status: 302, headers: { Location: `https://x.test/?key=${KEY}` } }),
      () => Response.json({ Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ ErrorCondition: { Description: `key ${KEY} is not authorized` } }] } } }),
    ]
    const statuses = []
    for (const reply of replies) {
      const res = await setup({}, reply).handle(ask())
      statuses.push(res.status)
      expect(await res.text() + JSON.stringify([...res.headers])).not.toContain(KEY)
    }
    expect(statuses).toEqual([200, 502, 502, 502, 502, 502])
    // A fetch that throws at once, instead of rejecting.
    const throws = ((url: string) => { throw new Error(url) }) as unknown as typeof fetch
    const res = await createHandler({ config: { ...config(), busTimeKey: KEY }, store: new MemoryStore(), fetch: throws })(ask())
    expect([res.status, await res.text()]).toEqual([502, '{"error":"bus times unavailable"}'])
    expect(JSON.stringify(logs.flatMap((l) => l.mock.calls.map((c) => c.map(String))))).not.toContain(KEY)
  })

  it('works with Google off, and refuses without its own key, for a bad request or before the IP header is pinned', async () => {
    const off = setup({ googleKey: '', limits: config({ disabled: true }).limits })
    expect((await off.handle(ask())).status).toBe(200)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const cases: [Partial<Config>, unknown, number][] = [
      [{ busTimeKey: undefined }, M15, 503], [{ requirePinnedIp: true }, M15, 503], [{}, { ...M15, stopId: '1&key=x' }, 400], [{}, { ...M15, key: 'x' }, 400],
    ]
    for (const [over, body, status] of cases) {
      const { handle, urls } = setup(over)
      expect((await handle(ask(body))).status).toBe(status)
      expect(urls).toHaveLength(0)
    }
  })

  it('keeps one network to its share of Bus Time calls, so others still get theirs', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(1_800_000_000_000)
    const { handle, urls, store } = setup({ limits: config({ perIpPerMinute: 100, busUpstreamPerMinute: 4, busIpPerMinute: 2 }).limits })
    const statuses = async (ip: string, stops: string[]) => {
      const out = []
      for (const stopId of stops) out.push((await handle(ask({ ...M15, stopId }, ip))).status)
      return out
    }
    // Shared answers cost nothing, before the limit or after it.
    expect(await statuses('192.0.2.1', ['1', '1', '2', '3', '4', '1'])).toEqual([200, 200, 200, 429, 429, 200])
    expect(store.ip.get('bus-upstream')).toBe(2)
    expect(await statuses('192.0.2.2', ['1', '3', '4'])).toEqual([200, 200, 200])
    expect(urls).toHaveLength(4)
  })

  it('counts callers that arrive together as one call, against one network', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(1_800_000_000_000)
    const { handle, urls, store } = setup({ limits: config({ perIpPerMinute: 100, busIpPerMinute: 1 }).limits })
    // The same stop, the same network twice and another one: one call, one share used.
    const all = await Promise.all(['192.0.2.1', '192.0.2.1', '192.0.2.2'].map((ip) => handle(ask(M15, ip))))
    expect(all.map((r) => r.status)).toEqual([200, 200, 200])
    expect(urls).toHaveLength(1)
    expect([...store.ip].filter(([k]) => k.startsWith('bus'))).toEqual([[expect.stringMatching(/^bus:/), 1], ['bus-upstream', 1]])
  })

  it('a network over its share is refused alone: others waiting on the same stop still get an answer', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(1_800_000_000_000)
    const { handle, urls, store } = setup({ limits: config({ perIpPerMinute: 100, busIpPerMinute: 1 }).limits })
    await handle(ask({ ...M15, stopId: '1' }, '192.0.2.1')) // its share is used
    // Its check is held until the others are waiting on it.
    const takeIp = store.takeIp.bind(store)
    let open = () => {}
    let held = 0
    const gate = new Promise<void>((resolve) => { open = resolve })
    store.takeIp = async (hash, limit) => { if (hash.startsWith('bus:') && held++ === 0) await gate; return takeIp(hash, limit) }
    const first = handle(ask(M15, '192.0.2.1'))
    await vi.waitFor(() => expect(held).toBe(1))
    let read = 0
    const rest = ['192.0.2.1', '192.0.2.2', '192.0.2.2'].map((ip) => {
      const req = ask(M15, ip)
      const json = req.json.bind(req)
      req.json = async () => { const body = await json(); read++; return body }
      return handle(req)
    })
    // Nothing between reading its body and waiting on the shared call leaves the microtask queue,
    // so once every body is read, one timer tick has them all waiting.
    await vi.waitFor(() => expect(read).toBe(3))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(held).toBe(1) // nobody else has been counted: they are waiting
    open()
    expect((await Promise.all([first, ...rest])).map((r) => r.status)).toEqual([429, 429, 200, 200])
    expect(held).toBe(2)
    expect(urls).toHaveLength(2)
    expect(store.ip.get('bus-upstream')).toBe(2)
  })

  it('an answer that runs out while it is looked up can’t skip the network’s share', async () => {
    let now = 1_800_000_000_000
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { handle, urls, store } = setup()
    await handle(ask())
    now += 29_999
    clock.mockImplementation(() => now++) // time passes at every look
    for (let i = 0; i < 3; i++) await handle(ask())
    const share = [...store.ip].find(([k]) => k.startsWith('bus:'))![1]
    expect([urls.length, share, store.ip.get('bus-upstream')]).toEqual([2, 2, 2])
  })

  it('refuses when a network’s share can’t be checked', async () => {
    quiet()
    const { handle, urls, store } = setup()
    const takeIp = store.takeIp.bind(store)
    store.takeIp = async (hash, limit) => { if (hash.startsWith('bus:')) throw new Error('db down'); return takeIp(hash, limit) }
    expect((await handle(ask())).status).toBe(503)
    expect(urls).toHaveLength(0)
  })

  it('limits each caller and, for calls to Bus Time, all callers together', async () => {
    const mine = setup({ limits: config({ perIpPerMinute: 1 }).limits })
    expect([(await mine.handle(ask())).status, (await mine.handle(ask())).status]).toEqual([200, 429])
    const all = setup({ limits: config({ perIpPerMinute: 100, busUpstreamPerMinute: 1 }).limits })
    // The repeat is a shared answer, so it still works.
    const statuses = []
    for (const stopId of ['1', '2', '1']) statuses.push((await all.handle(ask({ ...M15, stopId }))).status)
    expect(statuses).toEqual([200, 503, 200])
    expect(all.urls).toHaveLength(1)
  })
})
