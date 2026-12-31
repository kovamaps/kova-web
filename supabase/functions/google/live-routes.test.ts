import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHandler, type Bucket, type Config, type Store } from './handler'
import handlerSource from './handler.ts?raw'
import { COST_MILLS } from './policy'

// Every route the deployed function (version 11) answers, so a release can't drop one that a shipped
// app or the website uses. Offline: Google, Bus Time, NYC DOT, Supabase Auth and Postgres are stubs.

const ANON = 'sb_publishable_test'
const PLACE = 'ChIJOwg_06VPwokRYv534QaPC8g'
const here = { latitude: 40.7484, longitude: -73.9857 }
const point = { location: { latLng: here } }
const SIRI = { Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: [] }] } } }

interface LiveRoute {
  route: string
  kind: string
  query?: string
  body?: unknown
  status?: number
  /** Where the stubbed call must go; none for a route that calls nobody. */
  upstream?: string
  /** What the call is billed at, in mills, against the global budget. */
  mills: number
  signedInOnly?: boolean
}
const LIVE: LiveRoute[] = [
  { route: 'POST /places/search', kind: 'search', body: { query: 'Empire State Building', near: here }, upstream: 'places.googleapis.com', mills: COST_MILLS.details },
  { route: 'GET /places/photo', kind: 'photo', query: '?name=places/abc/photos/def&maxWidth=800', status: 302, upstream: 'places.googleapis.com', mills: COST_MILLS.photo },
  { route: 'POST /places/list', kind: 'list', body: { query: 'coffee', center: here, radius: 3000 }, upstream: 'places.googleapis.com', mills: COST_MILLS.list },
  { route: 'POST /places/nearby', kind: 'nearby', body: { ...here, radius: 3000, types: ['cafe'] }, upstream: 'places.googleapis.com', mills: COST_MILLS.nearby },
  { route: 'POST /transit', kind: 'transit', body: { origin: here, destination: here }, upstream: 'routes.googleapis.com', mills: COST_MILLS.transit },
  { route: 'POST /places/autocomplete', kind: 'autocomplete', body: { input: 'cof', sessionToken: 'abc' }, upstream: 'places.googleapis.com', mills: COST_MILLS.autocomplete },
  { route: 'POST /places/textsearch', kind: 'textsearch', body: { textQuery: 'coffee', fieldMask: 'places.id,places.displayName' }, upstream: 'places.googleapis.com', mills: COST_MILLS.textPro },
  { route: 'POST /places/nearbysearch', kind: 'nearbysearch', body: { includedTypes: ['cafe'], fieldMask: 'places.id,places.rating', locationRestriction: { circle: { center: here, radius: 2000 } } }, upstream: 'places.googleapis.com', mills: COST_MILLS.nearbyEnterprise },
  { route: 'POST /places/details', kind: 'details', body: { placeId: PLACE, fieldMask: 'id,displayName,rating,reviews' }, upstream: 'places.googleapis.com', mills: COST_MILLS.detailsAtmosphere },
  { route: 'POST /routes', kind: 'routes', body: { origin: point, destination: point, travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE', fieldMask: 'routes.duration' }, upstream: 'routes.googleapis.com', mills: COST_MILLS.routesPro },
  // No usage in the stub's reply, so the whole reservation stays: checked as "more than nothing".
  { route: 'POST /gemini', kind: 'gemini', body: { model: 'gemini-3.8-flash', contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }, upstream: 'generativelanguage.googleapis.com', mills: NaN, signedInOnly: true },
  { route: 'POST /photo-ticket', kind: 'ticket', body: {}, mills: 0, signedInOnly: true },
  { route: 'POST /mta/bus-arrivals', kind: 'bus', body: { line: 'M15', stopId: 'MTA_401706' }, upstream: 'bustime.mta.info', mills: 0 },
]

const limits: Config['limits'] = {
  disabled: false, perIpPerMinute: 100, signedInIpPerMinute: 100, ipLookupsPerMinute: 100, perUserPerMinute: 100,
  busIpDaily: 100, busUpstreamDaily: 100, busUpstreamPerMinute: 100, busIpPerMinute: 100,
  dailyBudgetMills: 10_000, ipDailyBudgetMills: 10_000, signedInIpDailyBudgetMills: 10_000, userDailyBudgetMills: 10_000,
  installDailyBudgetMills: 10_000, anonExpensiveDailyMills: 10_000, signedInReservedShare: 0,
}

function setup(over: Partial<Config> = {}) {
  const spend = new Map<string, number>()
  const minutes = new Map<string, number>()
  const hosts: string[] = []
  const take = async (key: string, limit: number) => { minutes.set(key, (minutes.get(key) ?? 0) + 1); return minutes.get(key)! <= limit }
  const fits = async (buckets: Bucket[], mills: number) => buckets.findIndex((b) => (spend.get(b.key) ?? 0) + mills > b.budget)
  const store: Store = {
    takeMinute: take,
    takeBusMinute: take,
    fits,
    async reserve(buckets, mills) {
      const full = await fits(buckets, mills)
      if (full >= 0) return { verdict: 'over', over: full, day: '20261231' }
      for (const b of buckets) spend.set(b.key, (spend.get(b.key) ?? 0) + mills)
      return { verdict: 'ok', day: '20261231' }
    },
    async release(keys, mills) { for (const k of keys) spend.set(k, (spend.get(k) ?? 0) - mills) },
    async charge(keys, mills) { for (const k of keys) spend.set(k, (spend.get(k) ?? 0) + mills) },
    async cacheGet() { return undefined },
    async cachePut() {},
    async cacheDelete() {},
  }
  const upstream = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    hosts.push(url.host)
    if (url.host === 'webcams.nyctmc.org') return Response.json([{ id: 'c1', name: 'Cam', latitude: 40.7, longitude: -74, isOnline: 'true', imageUrl: 'https://x.test/1.jpg' }])
    if (url.host === 'bustime.mta.info') return Response.json(SIRI)
    if (url.host === 'routes.googleapis.com') return Response.json({ routes: [{ duration: '60s' }] })
    if (url.host === 'generativelanguage.googleapis.com') return Response.json({ candidates: [{ content: { parts: [{ text: 'hi' }] } }] })
    if (url.pathname.endsWith('/media')) return Response.json({ photoUri: 'https://lh3.googleusercontent.com/p/x' })
    if (url.pathname.endsWith(':autocomplete')) return Response.json({ suggestions: [] })
    if (/:search(Text|Nearby)$/.test(url.pathname)) return Response.json({ places: [{ id: PLACE }] })
    if (url.pathname === `/v1/places/${PLACE}`) return Response.json({ id: PLACE })
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  const handle = createHandler({
    config: {
      googleKey: 'g', geminiKey: 'gk', busTimeKey: 'mta', anonKeys: [ANON], bundleId: 'b', origins: ['https://app.kovamaps.com'], ipKey: 'test-secret', ipHeader: 'x-real-ip', requirePinnedIp: true,
      gemini: { models: ['gemini-3.8-flash'], maxOutputTokens: 1024, maxThinkingTokens: 8192, pricing: { 'gemini-3.8-flash': { inPerM: 0.5, outPerM: 3, inputTokens: 65_536 } } },
      limits, ...over,
    },
    store, fetch: upstream,
    verifyUser: async (token) => (token === 'user-token' ? { id: 'user-1', anonymous: false } : null),
  })
  return { handle, spend, hosts }
}
const ask = ({ route, query = '', body }: LiveRoute, headers: Record<string, string> = {}) => {
  const [method, path] = route.split(' ')
  return new Request(`https://x.supabase.co/google${path}${query}`, {
    method, headers: { apikey: ANON, 'x-real-ip': '203.0.113.7', 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  })
}
const signedIn = { authorization: 'Bearer user-token' }

describe('every route of the live version still answers', () => {
  beforeEach(() => { for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {}) })
  afterEach(() => vi.restoreAllMocks())

  it('the routing table is exactly the live one', () => {
    const table = handlerSource.slice(handlerSource.indexOf('const ROUTES'), handlerSource.indexOf('/** Largest request body'))
    const routes = [...table.matchAll(/'((?:GET|POST) \/[^']+)': '(\w+)'/g)].map((m) => [m[1], m[2]])
    expect(Object.fromEntries(routes)).toEqual(Object.fromEntries(LIVE.map((r) => [r.route, r.kind])))
  })

  for (const live of LIVE) {
    it(live.route, async () => {
      const { handle, spend, hosts } = setup()
      expect((await handle(ask(live, signedIn))).status).toBe(live.status ?? 200)
      expect([...new Set(hosts)]).toEqual(live.upstream ? [live.upstream] : [])
      if (Number.isNaN(live.mills)) expect(spend.get('global')).toBeGreaterThan(0)
      else expect(spend.get('global') ?? 0).toBe(live.mills)

      // Without a session: the same answer, or 403 where a session is needed.
      const anonymous = setup()
      expect((await anonymous.handle(ask(live))).status).toBe(live.signedInOnly ? 403 : live.status ?? 200)
      if (live.signedInOnly) expect(anonymous.hosts).toEqual([])

      // A session that isn't valid, a wrong public key and a foreign site are refused, before any call.
      const refused = setup()
      expect((await refused.handle(ask(live, { authorization: 'Bearer nonsense' }))).status).toBe(401)
      expect((await refused.handle(ask(live, { apikey: 'wrong' }))).status).toBe(401)
      expect((await refused.handle(ask(live, { origin: 'https://evil.test' }))).status).toBe(403)
      expect(refused.hosts).toEqual([])

      // Google's budget and switch stop Google routes, and only those.
      const isGoogle = !!live.upstream?.endsWith('googleapis.com')
      const spent = setup({ limits: { ...limits, dailyBudgetMills: 1 } })
      expect((await spent.handle(ask(live, signedIn))).status).toBe(isGoogle ? 429 : live.status ?? 200)
      const off = setup({ limits: { ...limits, disabled: true } })
      expect((await off.handle(ask(live, signedIn))).status).toBe(live.kind === 'bus' ? 200 : 503)
      if (isGoogle) expect([...spent.hosts, ...off.hosts]).toEqual([])
    })
  }

  it('GET /nyc/cameras', async () => {
    const { handle, spend } = setup()
    const res = await handle(ask({ route: 'GET /nyc/cameras', kind: '', mills: 0 }))
    expect([res.status, (await res.json()).length, spend.size]).toEqual([200, 1, 0])
  })

  it('anything else is a 404', async () => {
    const { handle } = setup()
    for (const route of ['GET /places/search', 'POST /nyc/cameras', 'POST /places', 'GET /mta/bus-arrivals']) {
      expect((await handle(ask({ route, kind: '', mills: 0, body: route.startsWith('POST') ? {} : undefined }))).status, route).toBe(404)
    }
  })
})
