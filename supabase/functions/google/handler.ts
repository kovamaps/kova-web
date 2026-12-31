// The Google proxy's request handling, with its database and network passed in so Vitest can
// run it offline (handler.test.ts). index.ts wires it to Deno, Supabase and the real fetch.

import { BUS_CACHE_MS, BUS_FAILURE_CACHE_MS, busTimeUrl, parseBusRequest, quotesKey, trimBusReply, type BusRequest } from './bustime.ts'
import {
  CACHE_TTL_SECONDS, COST_MILLS, DETAIL_FIELDS, LIST_FIELDS, SEARCH_ID_FIELDS, asObject, clientIp, isLatLng, isPlaceId,
  isHttpsUrl, isPlaceTypes, isQuery, isTimestamp, photoMediaUrl, searchCacheKey, secondsToUtcMidnight, hmacHex, type Limits, type Route, type Sku,
} from './policy.ts'

/** Postgres side: limits and cache. Limit calls throw when the database can't answer. */
export interface Store {
  /** Counts one request for this IP this minute; false when over `limit`. */
  takeIp(ipHash: string, limit: number): Promise<boolean>
  /** Reserves `mills` of today's spend for this IP and for everyone. Nothing is reserved when
   *  either budget would be passed: 'ip' or 'daily' says which. */
  reserveDaily(ipHash: string, mills: number, ipBudget: number, budget: number): Promise<Reservation>
  /** Gives back a reservation for a call Google answered with an error. Never throws. */
  releaseDaily(ipHash: string, mills: number, day: string): Promise<void>
  /** Read-only: whether `mills` more would still fit both of today's budgets. Reserves nothing. */
  budgetFits(ipHash: string, mills: number, ipBudget: number, budget: number): Promise<'ok' | 'ip' | 'daily'>
  cacheGet(key: string): Promise<unknown | undefined>
  cachePut(key: string, route: Route, body: unknown, ttlSeconds: number): Promise<void>
  cacheDelete(key: string): Promise<void>
}

/** A reservation's outcome and the UTC day (YYYYMMDD) it was counted on. */
export interface Reservation {
  verdict: 'ok' | 'half' | 'ip' | 'daily'
  day: string
}

export interface Config {
  googleKey: string
  anonKey: string
  bundleId: string
  /** MTA Bus Time key (MTA_BUS_TIME_API_KEY); /mta/bus-arrivals answers 503 without it. */
  busTimeKey?: string
  origins: string[]
  limits: Limits
  /** The one header that carries the caller's IP, when pinned (GOOGLE_IP_HEADER). */
  ipHeader?: string
  /** Production: refuse billed calls (503) until ipHeader is pinned, so forged forwarding headers
   *  can't spread one caller over many buckets. Off only for local serve (GOOGLE_IP_UNPINNED_OK=1). */
  requirePinnedIp?: boolean
  /** Secret key for the caller-IP buckets (the service-role key in production). */
  ipKey: string
}

export interface Deps {
  config: Config
  /** null when the service-role settings are missing: Google routes then refuse (fail closed). */
  store: Store | null
  fetch: typeof fetch
}

const TRANSIT_FIELDS = [
  'routes.duration', 'routes.distanceMeters', 'routes.polyline.encodedPolyline', 'routes.description',
  'routes.legs.steps.transitDetails', 'routes.legs.steps.travelMode', 'routes.legs.steps.staticDuration',
  'routes.legs.steps.polyline.encodedPolyline', 'routes.legs.steps.navigationInstruction',
  'routes.legs.steps.distanceMeters', 'routes.travelAdvisory.transitFare',
].join(',')

const ROUTES: Record<string, Route> = {
  'POST /places/search': 'search',
  'GET /places/photo': 'photo',
  'POST /places/list': 'list',
  'POST /places/nearby': 'nearby',
  'POST /transit': 'transit',
  // The apps' live buses: MTA Bus Time, not Google. No spend budget, same minute limit.
  'POST /mta/bus-arrivals': 'bus',
}

// Google content may only be kept on the user's own device, so every cacheable reply is
// `private`: browsers may keep it, shared caches and CDNs may not.
function json(body: unknown, status: number, headers: HeadersInit, cacheSeconds = 0, extra: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, ...extra, 'Content-Type': 'application/json', 'Cache-Control': cacheSeconds ? `private, max-age=${cacheSeconds}` : 'no-store' },
  })
}

class Refused extends Error {
  readonly response: Response
  constructor(response: Response) {
    super('refused')
    this.response = response
  }
}

export function createHandler({ config, store, fetch: fetchImpl }: Deps): (req: Request) => Promise<Response> {
  let loggedIpSource = false
  let loggedMissingPin = false
  let loggedPinGone = false
  let cameraList: { at: number; body: string } | null = null
  let cameraRefresh: Promise<string | null> | null = null
  let cameraFailedAt = -Infinity
  /** NYC DOT's online cameras with an https still, as JSON; null if the list can't be had. */
  const fetchCameras = async (): Promise<string | null> => {
    const r = await fetchImpl('https://webcams.nyctmc.org/api/cameras', { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) }).catch(() => null)
    if (!r || !r.ok) return null
    const list = await r.json().catch(() => null)
    if (!Array.isArray(list)) return null
    // Coordinates and ids that arrive as numeric strings / numbers are kept, not dropped; each id once.
    const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)
    const seen = new Set<string>()
    const cameras = list.flatMap((c) => {
      if (!c || String(c.isOnline).toLowerCase() !== 'true' || typeof c.imageUrl !== 'string' || !c.imageUrl.startsWith('https://')) return []
      const id = typeof c.id === 'number' && Number.isFinite(c.id) ? String(c.id) : c.id
      const latitude = num(c.latitude), longitude = num(c.longitude)
      // Validated before the id is claimed, so a bad first copy can't hide a good duplicate.
      if (typeof id !== 'string' || !id || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return []
      if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0)) return []
      if (seen.has(id)) return []
      seen.add(id)
      return [{ id, name: typeof c.name === 'string' ? c.name : undefined, latitude, longitude, isOnline: 'true', imageUrl: c.imageUrl }]
    })
    return JSON.stringify(cameras)
  }
  /** Bus Time answers by stop and line, shared for BUS_CACHE_MS; failures for BUS_FAILURE_CACHE_MS. */
  const busAnswers = new Map<string, BusAnswer>()
  /** Bus Time calls in progress, so callers that arrive together share one. */
  const busPending = new Map<string, Promise<BusOutcome>>()
  type BusAnswer = { until: number; body: Record<string, unknown> | null } // `until`: on the clock that never goes back; no body: Bus Time failed
  /** `overShare`: the network that asked has used its share, which says nothing about other callers. */
  type BusOutcome = BusAnswer | { overShare: string } | 'busy' | 'unavailable'
  /** The answer for a stop and line that may still be shared, if there is one. */
  const freshBus = (cacheKey: string): BusAnswer | undefined => {
    const known = busAnswers.get(cacheKey)
    return known && performance.now() < known.until ? known : undefined
  }
  const fetchBus = async (r: BusRequest, key: string, cacheKey: string, ipHash: string): Promise<BusOutcome> => {
    const keep = (answer: BusAnswer): BusAnswer => {
      if (busAnswers.size >= 5000) busAnswers.clear()
      busAnswers.set(cacheKey, answer)
      return answer
    }
    /** Only a fixed word and the status are logged: an error, URL or body could quote the key. */
    const failed = (kind: 'http' | 'timeout' | 'network' | 'unreadable' | 'not-siri' | 'quoted-key', status?: number): BusAnswer => {
      console.error(`google: Bus Time failed: ${kind}, status ${status ?? 'none'}`)
      // Counted from now, not from when it was asked: a timeout alone takes 8 s.
      return keep({ until: performance.now() + BUS_FAILURE_CACHE_MS, body: null })
    }
    try {
      // The asking network's share first: once over it, it must not touch the total. A call the total
      // then refuses has still used some share, which changes little: until the minute ends, and both
      // counts with it, a new call would be refused anyway.
      if (!(await store!.takeIp(`bus:${ipHash}`, config.limits.busIpPerMinute))) return { overShare: ipHash }
      // Every caller together, so many networks can't use up the server's MTA key.
      if (!(await store!.takeIp('bus-upstream', config.limits.busUpstreamPerMinute))) return 'busy'
    } catch (e) {
      console.error('google: bus limits failed', (e as Error).message)
      return 'unavailable'
    }
    const at = performance.now()
    let status: number | undefined
    try {
      const res = await fetchImpl(busTimeUrl(r, key), { headers: { Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(8000) })
      status = res.status
      if (!res.ok) return failed('http', status)
      const body = trimBusReply(await res.json())
      if (!body) return failed('not-siri', status)
      // Bus Time's error texts are passed on; one that quoted the key would not be.
      if (quotesKey(body, key)) return failed('quoted-key', status)
      return keep({ until: at + BUS_CACHE_MS, body })
    } catch (e) {
      const timedOut = e instanceof DOMException && e.name === 'TimeoutError'
      return failed(timedOut ? 'timeout' : status === undefined ? 'network' : 'unreadable', status)
    }
  }
  const cors = (origin: string | null): HeadersInit => ({
    'Access-Control-Allow-Origin': origin && config.origins.includes(origin) ? origin : config.origins[0],
    'Access-Control-Allow-Headers': 'apikey, authorization, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  })

  return async (req) => {
    const origin = req.headers.get('origin')
    const h = cors(origin)
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h })

    const url = new URL(req.url)
    const apikey = req.headers.get('apikey') ?? url.searchParams.get('apikey')
    if (!config.anonKey || apikey !== config.anonKey) return json({ error: 'unauthorized' }, 401, h)
    if (origin && !config.origins.includes(origin)) return json({ error: 'origin not allowed' }, 403, h)

    // Path after the function name, e.g. /google/places/search → /places/search
    const path = url.pathname.replace(/^\/google/, '')
    const route = ROUTES[`${req.method} ${path}`]

    const unavailable = () => json({ error: 'Google features are unavailable right now' }, 503, h, 0, { 'Retry-After': '60' })

    let ipHash = ''
    const overBudget = (verdict: 'ip' | 'daily') => {
      const message = verdict === 'ip' ? 'Too many Google requests from this network today' : 'Google features are paused for today'
      return new Refused(json({ error: message }, 429, h, 0, { 'Retry-After': String(secondsToUtcMidnight()) }))
    }
    const requirePin = () => {
      if (config.requirePinnedIp && !config.ipHeader) {
        if (!loggedMissingPin) {
          loggedMissingPin = true // once per instance, not on every request
          console.error('google: GOOGLE_IP_HEADER is not set; billed calls are refused until it is (see docs/google-cost.md)')
        }
        throw new Refused(unavailable())
      }
    }

    /** Reserves one billed call's cost right before it's made. Fails closed. */
    const reserve = async (sku: Sku): Promise<string> => {
      requirePin()
      let r: Reservation
      try {
        r = await store!.reserveDaily(ipHash, COST_MILLS[sku], config.limits.ipDailyBudgetMills, config.limits.dailyBudgetMills)
      } catch (e) {
        console.error('google daily reserve failed', (e as Error).message)
        throw new Refused(unavailable())
      }
      // Sent once a day (Postgres keeps the flag): hook a log alert to it.
      if (r.verdict === 'half') console.warn(`GOOGLE_SPEND_ALERT: today's Google spend passed 50% of $${config.limits.dailyBudgetMills / 1000}`)
      if (r.verdict === 'ok' || r.verdict === 'half') return r.day
      throw overBudget(r.verdict)
    }

    /** Read-only check that a `sku` call would still fit the budgets; reserves nothing. Fails closed. */
    const ensureFits = async (sku: Sku): Promise<void> => {
      requirePin()
      let verdict: 'ok' | 'ip' | 'daily'
      try {
        verdict = await store!.budgetFits(ipHash, COST_MILLS[sku], config.limits.ipDailyBudgetMills, config.limits.dailyBudgetMills)
      } catch (e) {
        console.error('google budget check failed', (e as Error).message)
        throw new Refused(unavailable())
      }
      if (verdict !== 'ok') throw overBudget(verdict)
    }

    /** A Google reply's JSON object. An error reply passes its body through; a successful reply
     *  whose body can't be read (cut off, timed out, not JSON) is a 502 that nothing caches. The
     *  call keeps its reservation then, since Google answered 200 and billed it. */
    const replyBody = async (r: Response, list?: 'places' | 'routes'): Promise<Record<string, unknown>> => {
      const data = asObject(await r.json().catch(() => undefined))
      // Google leaves the list out when there are no results; when present it must be an array of
      // objects (places also need an id), or the app would cache or trip over a broken entry.
      const entries = data && list ? data[list] : undefined
      const entryOk = (e: unknown) => !!asObject(e) && (list !== 'places' || isPlaceId(asObject(e)!.id))
      const shapeOk = !!data && (!list || entries === undefined || (Array.isArray(entries) && entries.every(entryOk)))
      if (r.ok && !shapeOk) throw new Refused(json({ error: 'unreadable Google reply' }, 502, h))
      return data ?? {}
    }

    /** One Google call. `sku` is what it bills; null for the free id-only search. */
    const google = async (target: string, init: RequestInit & { fieldMask?: string }, sku: Sku | null): Promise<Response> => {
      const day = sku ? await reserve(sku) : null
      const headers: Record<string, string> = {
        'X-Goog-Api-Key': config.googleKey,
        'X-Ios-Bundle-Identifier': config.bundleId,
        'Content-Type': 'application/json',
      }
      if (init.fieldMask) headers['X-Goog-FieldMask'] = init.fieldMask
      // Google bills successful calls only, so a reply that is an error gives its reservation back,
      // to the day it was taken from. A call that never answers keeps it: Google may have billed
      // it before the connection dropped.
      // A Google call that hangs is given up after 10 s; like any call without an answer, it keeps
      // its reservation.
      const res = await fetchImpl(target, { ...init, headers, signal: AbortSignal.timeout(10_000) })
      if (sku && day && !res.ok) await store!.releaseDaily(ipHash, COST_MILLS[sku], day)
      return res
    }

    if (route) {
      // Bus Time is not Google: Google's kill switch and key don't apply to it.
      if (route !== 'bus') {
        if (config.limits.disabled) return json({ error: 'Google features are paused' }, 503, h, 0, { 'Retry-After': '3600' })
        if (!config.googleKey) return json({ error: 'GOOGLE_API_KEY not configured' }, 500, h)
      }
      if (!store || !config.ipKey) {
        console.error('google limits unavailable: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing')
        return unavailable()
      }
      try {
        const { ip, source } = clientIp(req.headers, config.ipHeader)
        // Which header supplied the caller's IP (never the IP itself), once per instance: the
        // rollout check uses it to confirm the header can't be set by the caller.
        if (!loggedIpSource) {
          loggedIpSource = true
          console.log(`google: caller IP from ${source}`)
        }
        if (ip === 'unknown' && config.ipHeader) {
          // The pinned header is missing: the platform changed. Refuse rather than put every caller
          // in one bucket (which would make the whole site share one caller's limits).
          if (!loggedPinGone) {
            loggedPinGone = true // once per instance, not on every request
            console.error(`google: pinned caller IP header ${config.ipHeader} is missing`)
          }
          return unavailable()
        }
        if (ip === 'unknown') console.warn('google: no caller IP header; this request shares the "unknown" bucket')
        ipHash = await hmacHex(config.ipKey, `kova-google-rate:${ip}`)
        // For the rollout check (scripts/check-ip-header.sh): every reply says which header set the
        // caller's bucket, and gives a short one-way tag of that bucket. Neither reveals an address.
        Object.assign(h, { 'X-Kova-Ip-Source': source, 'X-Kova-Ip-Bucket': ipHash.slice(0, 12) })
        const allowed = await store.takeIp(ipHash, config.limits.perIpPerMinute)
        if (!allowed) return json({ error: 'Too many requests. Try again in a minute.' }, 429, h, 0, { 'Retry-After': '60' })
      } catch (e) {
        console.error('google rate limit failed', (e as Error).message)
        return unavailable()
      }
    }

    // Every body is checked before any spend is reserved.
    const body = req.method === 'POST' ? asObject(await req.json().catch(() => null)) : null
    if (route && req.method === 'POST' && !body) return json({ error: 'JSON object body required' }, 400, h)
    const b = body ?? {}

    try {
      if (route === 'bus') {
        const busKey = config.busTimeKey
        const noBuses = (status: number, retryAfter: number) => json({ error: 'bus times unavailable' }, status, h, 0, { 'Retry-After': String(retryAfter) })
        if (!busKey) return noBuses(503, 3600)
        const parsed = parseBusRequest(b)
        if (typeof parsed === 'string') return json({ error: parsed }, 400, h)
        requirePin()
        const key = `${parsed.operator}|${parsed.line}|${parsed.stopId}|${parsed.maxVisits}`
        let known = freshBus(key)
        while (!known) {
          let pending = busPending.get(key)
          if (!pending) {
            pending = fetchBus(parsed, busKey, key, ipHash).finally(() => busPending.delete(key))
            busPending.set(key, pending)
          }
          const answer = await pending
          if (answer === 'unavailable') return unavailable()
          if (answer === 'busy') return noBuses(503, 60)
          if ('overShare' in answer) {
            if (answer.overShare === ipHash) return json({ error: 'Too many requests. Try again in a minute.' }, 429, h, 0, { 'Retry-After': '60' })
            known = freshBus(key) // another network was refused, not this one: ask on this one's share
          } else known = answer
        }
        if (!known.body) return noBuses(502, 30)
        // Only for what is left of the 30 s, so the caller's own cache can't add another 30.
        return json(known.body, 200, h, Math.max(0, Math.floor((known.until - performance.now()) / 1000)))
      }

      if (route === 'search') {
        const { query, near } = b
        if (!isQuery(query)) return json({ error: 'query required' }, 400, h)
        if (near !== undefined && near !== null && !isLatLng(near)) return json({ error: 'near must be a latitude/longitude' }, 400, h)
        const key = await searchCacheKey(query, isLatLng(near) ? near : null)

        // Step 1: query → place id, with the free id-only Text Search.
        const findId = async (): Promise<string | null> => {
          const search: Record<string, unknown> = { textQuery: query, pageSize: 1, languageCode: 'en' }
          if (isLatLng(near)) search.locationBias = { circle: { center: { latitude: near.latitude, longitude: near.longitude }, radius: 500 } }
          const r = await google('https://places.googleapis.com/v1/places:searchText', { method: 'POST', body: JSON.stringify(search), fieldMask: SEARCH_ID_FIELDS }, null)
          const data = await replyBody(r, 'places')
          if (!r.ok) throw new Refused(json(data, r.status, h))
          const id = asObject((data.places as unknown[] | undefined)?.[0])?.id
          return isPlaceId(id) ? id : null
        }
        // Step 2: details for that one place, fetched fresh (billed).
        const details = (id: string) =>
          google(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}?languageCode=en`, { method: 'GET', fieldMask: DETAIL_FIELDS }, 'details')
        // Before a Text Search, a read-only check (google_budget_fits) that a Details call would
        // still fit the budgets, so once a budget is used up no further search reaches Google.
        // Nothing is reserved for the check: Details reserves its own cost, on the day it is made.
        const checkedSearch = async (): Promise<string | null> => {
          await ensureFits('details')
          return findId()
        }

        const hit = asObject(await store!.cacheGet(key))
        const cachedId = isPlaceId(hit?.id) ? hit.id : null
        let id = cachedId ?? (await checkedSearch())
        if (!id) return json({ places: [] }, 200, h, 3600)
        let r = await details(id)
        if (r.status === 404 && cachedId) {
          // Google retired or moved the cached id: forget it and look the place up again once,
          // unless the search still points at the same dead id.
          await store!.cacheDelete(key)
          const fresh = await checkedSearch()
          if (!fresh || fresh === cachedId) return json({ places: [] }, 200, h, 3600)
          id = fresh
          r = await details(id)
        }
        const place = await replyBody(r)
        if (!r.ok) return json(place, r.status, h)
        if (!isPlaceId(place.id)) return json({ error: 'unreadable place details' }, 502, h)
        // Ids are exempt from Google's caching limits; keep one only once Details has accepted it.
        if (id !== cachedId) await store!.cachePut(key, 'search', { id }, CACHE_TTL_SECONDS.search)
        return json({ places: [place] }, 200, h, 3600)
      }

      // NYC DOT's traffic cameras (public, keyless). Proxied because the list has no CORS headers;
      // nothing about the caller is sent on. Online cameras with an https picture only.
      if (req.method === 'GET' && path === '/nyc/cameras') {
        // Kept in memory for a minute, so repeated calls don't each fetch the list from NYC DOT.
        const camerasHeaders = { ...h, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' }
        // With no list yet and NYC DOT just failed, answer at once for 30 s instead of waiting 8 s.
        if (!cameraList && Date.now() - cameraFailedAt < 30_000) return json({ error: 'camera list unavailable' }, 502, h)
        if (!cameraList || Date.now() - cameraList.at >= 60_000) {
          // Requests that arrive together share one refresh.
          cameraRefresh ??= fetchCameras().finally(() => { cameraRefresh = null })
          const body = await cameraRefresh
          // A failed refresh serves the last list this instance had, if any.
          if (body) cameraList = { at: Date.now(), body }
          else if (!cameraList) {
            cameraFailedAt = Date.now()
            return json({ error: 'camera list unavailable' }, 502, h)
          }
          // NYC DOT is down: serve the last list and try again in 30 s, rather than making every
          // request wait out the 8 s timeout.
          else cameraList = { ...cameraList, at: Date.now() - 30_000 }
        }
        return new Response(cameraList.body, { status: 200, headers: camerasHeaders })
      }

      if (route === 'photo') {
        const maxWidth = Math.round(Math.min(1600, Math.max(100, Number(url.searchParams.get('maxWidth') ?? 800) || 800)))
        const media = photoMediaUrl(url.searchParams.get('name') ?? '', maxWidth)
        if (!media) return json({ error: 'bad photo name' }, 400, h)
        const r = await google(media, { method: 'GET' }, 'photo')
        const data = await replyBody(r)
        if (!r.ok) return json(data, r.status, h)
        if (!isHttpsUrl(data.photoUri)) return json({ error: 'unreadable Google reply' }, 502, h)
        // The same redirect for every caller (no credentials; the key is already in the URL), so it
        // is not varied by Origin: a page's CORS load and a plain retry may then share one cached
        // redirect (the browser may still separate them by credentials mode; the client doesn't
        // rely on it).
        const { Vary: _vary, ...redirectHeaders } = h as Record<string, string>
        return new Response(null, { status: 302, headers: { ...redirectHeaders, 'Access-Control-Allow-Origin': '*', Location: data.photoUri, 'Cache-Control': 'private, max-age=86400' } })
      }

      if (route === 'list') {
        const { query, center, radius } = b
        if (!isQuery(query)) return json({ error: 'query required' }, 400, h)
        if (center !== undefined && center !== null && !isLatLng(center)) return json({ error: 'center must be a latitude/longitude' }, 400, h)
        const list: Record<string, unknown> = { textQuery: query, pageSize: 20, languageCode: 'en' }
        if (isLatLng(center)) {
          list.locationBias = { circle: { center: { latitude: center.latitude, longitude: center.longitude }, radius: Math.min(50000, Math.max(200, Number(radius) || 3000)) } }
        }
        const r = await google('https://places.googleapis.com/v1/places:searchText', { method: 'POST', body: JSON.stringify(list), fieldMask: LIST_FIELDS }, 'list')
        return json(await replyBody(r, 'places'), r.status, h, r.ok ? 900 : 0)
      }

      if (route === 'nearby') {
        const { latitude, longitude, radius, types } = b
        if (!isLatLng({ latitude, longitude }) || !isPlaceTypes(types)) return json({ error: 'latitude, longitude and 1–10 place types required' }, 400, h)
        const nearby = {
          includedPrimaryTypes: types,
          maxResultCount: 12,
          rankPreference: 'POPULARITY',
          languageCode: 'en',
          locationRestriction: { circle: { center: { latitude, longitude }, radius: Math.min(50000, Math.max(100, Number(radius) || 3000)) } },
        }
        const r = await google('https://places.googleapis.com/v1/places:searchNearby', { method: 'POST', body: JSON.stringify(nearby), fieldMask: LIST_FIELDS }, 'nearby')
        return json(await replyBody(r, 'places'), r.status, h, r.ok ? 1800 : 0)
      }

      if (route === 'transit') {
        const { origin: o, destination: d, departureTime, arrivalTime } = b
        if (!isLatLng(o) || !isLatLng(d)) return json({ error: 'origin and destination required' }, 400, h)
        const time = (t: unknown) => t === undefined || t === null || isTimestamp(t)
        if (!time(departureTime) || !time(arrivalTime)) return json({ error: 'times must be RFC 3339 timestamps' }, 400, h)
        const transit: Record<string, unknown> = {
          origin: { location: { latLng: { latitude: o.latitude, longitude: o.longitude } } },
          destination: { location: { latLng: { latitude: d.latitude, longitude: d.longitude } } },
          travelMode: 'TRANSIT',
          computeAlternativeRoutes: true,
          languageCode: 'en-US',
        }
        if (arrivalTime) transit.arrivalTime = arrivalTime
        else if (departureTime) transit.departureTime = departureTime
        const r = await google('https://routes.googleapis.com/directions/v2:computeRoutes', { method: 'POST', body: JSON.stringify(transit), fieldMask: TRANSIT_FIELDS }, 'transit')
        return json(await replyBody(r, 'routes'), r.status, h)
      }

      return json({ error: 'not found' }, 404, h)
    } catch (e) {
      if (e instanceof Refused) return e.response
      return json({ error: (e as Error).message }, 500, h)
    }
  }
}
