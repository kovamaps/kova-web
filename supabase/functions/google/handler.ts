// The Google proxy's request handling, with its database and network passed in so Vitest can
// run it offline (handler.test.ts). index.ts wires it to Deno, Supabase and the real fetch.

import { BUS_CACHE_MS, BUS_FAILURE_CACHE_MS, busTimeUrl, parseBusRequest, quotesKey, trimBusReply, type BusRequest } from './bustime.ts'
import {
  CACHE_TTL_SECONDS, COST_MILLS, DETAIL_FIELDS, EXPENSIVE_SKUS, LIST_FIELDS, SEARCH_ID_FIELDS, SIGNED_IN_ONLY_SKUS, asObject, clientIp,
  isInstallId, isLatLng, isPlaceId, isPlatform, isGooglePhotoUrl, isPlaceTypes, isQuery, isTimestamp, photoMediaUrl, safeEqual, searchCacheKey,
  secondsToUtcMidnight, hmacHex, geminiMaxMills, geminiUsedMills, MAX_RESERVATION_MILLS, checkPhotoTicket, photoTicket, ticketWindow, utcDay,
  type GeminiSettings, type Limits, type Route, type Sku,
} from './policy.ts'
import {
  GEMINI_MAX_BODY_BYTES, buildAutocomplete, buildDetails, buildGemini, buildNearbySearch, buildRoutes, buildTextSearch, type BuildResult,
} from './requests.ts'

/** What a daily spend bucket is for; a 429 says which one was full. */
export type BucketKind = 'global' | 'anon' | 'ip' | 'user' | 'install' | 'anonx' | 'bus'

/**
 * One daily spend bucket. Keys are 'global', 'anon', or '<prefix>:<64 hex>' where the hex is an
 * HMAC of the IP bucket, user id or install id (never the raw value). Prefixes: ip (anonymous
 * callers from an IP), ipu (signed-in users from an IP; its kind is 'ip'), user, install, anonx.
 */
export interface Bucket { key: string; budget: number; kind: BucketKind }

/** Postgres side: limits and cache. Limit calls throw when the database can't answer. */
export interface Store {
  /** Counts one request for this key ('ip:…', 'ipu:…', 'ipv:…' or 'user:…') this minute; false when over `limit`. */
  takeMinute(key: string, limit: number): Promise<boolean>
  /** Counts one call to Bus Time this minute, for 'bus:<network hash>' or 'bus-upstream' (all
   *  networks together); false when over `limit`. */
  takeBusMinute(key: string, limit: number): Promise<boolean>
  /** Reserves `mills` of today's spend in every bucket, or in none when any would be passed
   *  (`over` is that bucket's index). `alertBudget` is the global budget, for the 50% alert. */
  reserve(buckets: Bucket[], mills: number, alertBudget: number): Promise<Reservation>
  /** Gives back a reservation for a call Google answered with an error. Never throws. */
  release(keys: string[], mills: number, day: string): Promise<void>
  /** Adds spend a call used beyond its reservation (a Gemini reply over its estimate), whatever
   *  the budgets say: the counts are real spend, so a bucket it fills refuses later calls. Never throws. */
  charge(keys: string[], mills: number, day: string): Promise<void>
  /** Read-only: the index of the first bucket `mills` more would pass, or -1 when all fit. */
  fits(buckets: Bucket[], mills: number): Promise<number>
  cacheGet(key: string): Promise<unknown | undefined>
  cachePut(key: string, route: Route, body: unknown, ttlSeconds: number): Promise<void>
  cacheDelete(key: string): Promise<void>
}

/** A reservation's outcome and the UTC day (YYYYMMDD) it was counted on. */
export interface Reservation {
  verdict: 'ok' | 'half' | 'over'
  /** With 'over': the index of the bucket that was full. */
  over?: number
  day: string
}

/** A verified caller. `anonymous` is Supabase anonymous auth (counts as not signed in). */
export interface VerifiedUser { id: string; anonymous: boolean }

export interface Config {
  googleKey: string
  /** MTA Bus Time key (MTA_BUS_TIME_API_KEY); /mta/bus-arrivals answers 503 without it. */
  busTimeKey?: string
  /** Gemini API key (GEMINI_API_KEY); /gemini answers 500 without it. */
  geminiKey?: string
  gemini?: GeminiSettings
  /** The project's public keys (anon JWT and/or publishable key): any one is a valid `apikey`. */
  anonKeys: string[]
  bundleId: string
  origins: string[]
  limits: Limits
  /** The one header that carries the caller's IP, when pinned (GOOGLE_IP_HEADER). */
  ipHeader?: string
  /** Production: refuse billed calls (503) until ipHeader is pinned, so forged forwarding headers
   *  can't spread one caller over many buckets. Off only for local serve (GOOGLE_IP_UNPINNED_OK=1). */
  requirePinnedIp?: boolean
  /** Secret key for the caller buckets and photo tickets (GOOGLE_BUCKET_SECRET; '' refuses). */
  ipKey: string
}

export interface Deps {
  config: Config
  /** null when the service-role settings are missing: Google routes then refuse (fail closed). */
  store: Store | null
  fetch: typeof fetch
  /** Checks a user access token: the user, null when the token is invalid or expired. Throws when
   *  it can't tell (auth down), which refuses the request (503). Missing: every token is invalid. */
  verifyUser?: ((token: string) => Promise<VerifiedUser | null>) & {
    /** The answer without an Auth lookup (a cached verified session), else undefined. */
    known?: (token: string) => Promise<VerifiedUser | null | undefined>
  }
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
  // iOS and Android (README.md)
  'POST /places/autocomplete': 'autocomplete',
  'POST /places/textsearch': 'textsearch',
  'POST /places/nearbysearch': 'nearbysearch',
  'POST /places/details': 'details',
  'POST /routes': 'routes',
  'POST /gemini': 'gemini',
  // Web: a day's photo ticket for the signed-in user (no Google call).
  'POST /photo-ticket': 'ticket',
  // iOS and Android: MTA Bus Time arrivals (not Google; no spend budget, same minute limits).
  'POST /mta/bus-arrivals': 'bus',
}

/** Largest request body each route accepts. */
const MAX_BODY_BYTES = 16 * 1024

const OVER_MESSAGES: Record<BucketKind, string> = {
  global: 'Google features are paused for today',
  anon: 'Google features are paused for today. Sign in to keep using them.',
  ip: 'Too many Google requests from this network today',
  user: 'You have reached today’s limit for Google features',
  install: 'This device has reached today’s limit for Google features',
  anonx: 'Sign in to see more place details and live-traffic routes today',
  bus: 'Too many bus arrival requests from this network today',
}

// Google content may only be kept on the user's own device, so every cacheable reply is
// `private`: browsers may keep it, shared caches and CDNs may not.
function json(body: unknown, status: number, headers: HeadersInit, cacheSeconds = 0, extra: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, ...extra, 'Content-Type': 'application/json', 'Cache-Control': cacheSeconds ? `private, max-age=${cacheSeconds}` : 'no-store' },
  })
}

/** A reservation held for one call: which buckets, how much, and on which UTC day. */
interface Held { keys: string[]; mills: number; day: string }

/** The request body as text, or null once it passes `max` bytes (stops reading there). */
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return ''
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > max) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
  } catch {
    return ''
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    all.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder().decode(all)
}

class Refused extends Error {
  readonly response: Response
  constructor(response: Response) {
    super('refused')
    this.response = response
  }
}

export function createHandler({ config, store, fetch: fetchImpl, verifyUser }: Deps): (req: Request) => Promise<Response> {
  /** Mills this instance has reserved for Gemini calls still in flight, by bucket key. */
  const geminiInFlight = new Map<string, number>()
  const addInFlight = (keys: string[], mills: number) => {
    for (const k of keys) {
      const next = (geminiInFlight.get(k) ?? 0) + mills
      if (next > 0) geminiInFlight.set(k, next)
      else geminiInFlight.delete(k)
    }
  }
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
  /** `overShare`: the network that asked has used its share, which says nothing about other callers.
   *  'busy': all networks together are over the minute's total; 'over': over the day's. */
  type BusOutcome = BusAnswer | { overShare: string } | 'busy' | 'over' | 'unavailable'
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
      // The asking network's share first: once over it, it must not touch the totals. A call a total
      // then refuses has still used some share, which changes little: until the minute ends, and both
      // counts with it, a new call would be refused anyway.
      if (!(await store!.takeBusMinute(`bus:${ipHash}`, config.limits.busIpPerMinute))) return { overShare: ipHash }
      // Every caller together, so many networks can't use up the server's MTA key: this minute, and
      // then today (last, so a call the minute refuses uses none of the day's allowance).
      if (!(await store!.takeBusMinute('bus-upstream', config.limits.busUpstreamPerMinute))) return 'busy'
      const upstream = await store!.reserve([{ key: 'busup', budget: config.limits.busUpstreamDaily, kind: 'bus' }], 1, config.limits.dailyBudgetMills)
      if (upstream.verdict === 'over') return 'over'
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
  const cors = (origin: string | null): Record<string, string> => ({
    'Access-Control-Allow-Origin': origin && config.origins.includes(origin) ? origin : config.origins[0],
    'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-kova-install, x-kova-platform',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  })
  const anonKeys = config.anonKeys.filter(Boolean)

  return async (req) => {
    const origin = req.headers.get('origin')
    const h = cors(origin)
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h })

    const url = new URL(req.url)
    const apikey = req.headers.get('apikey') ?? url.searchParams.get('apikey')
    // Compared in constant time, against every key (no early exit on the first match).
    const keyOk = anonKeys.reduce((ok, k) => safeEqual(apikey, k) || ok, false)
    if (!keyOk) return json({ error: 'unauthorized' }, 401, h)
    if (origin && !config.origins.includes(origin)) return json({ error: 'origin not allowed' }, 403, h)

    // Path after the function name, e.g. /google/places/search → /places/search
    const path = url.pathname.replace(/^\/google/, '')
    const route = ROUTES[`${req.method} ${path}`]

    const unavailable = () => json({ error: 'Google features are unavailable right now' }, 503, h, 0, { 'Retry-After': '60' })

    // Who is calling. Set below for Google routes only.
    let ipHash = ''
    let userHash: string | null = null
    let installHash: string | null = null

    // A shared budget (global, anonymous share, a user's) that is full of this instance's in-flight
    // Gemini reservations (upper bounds, most of which come back when they answer) says "try again
    // in a minute", but only when the refused call would fit once they are all given back; when the
    // spend itself has filled it, Retry-After runs to the UTC reset. (Other instances' reservations
    // aren't known here, so they count as spend: the answer errs towards "later".)
    /** This request's own Gemini reservation while it is counted in flight (not someone else's). */
    let ownInFlight = 0
    const overBudget = async (buckets: Bucket[], over: number, mills: number): Promise<Refused> => {
      const bucket = buckets[over]
      let wait = secondsToUtcMidnight()
      // Every bucket this call needs, with this instance's in-flight Gemini reservations on it
      // given back: a minute only if then ALL of them have room (not just the one that refused).
      const open = (b: Bucket) => Math.max(0, (geminiInFlight.get(b.key) ?? 0) - ownInFlight)
      if (bucket && open(bucket) > 0 && (bucket.kind === 'global' || bucket.kind === 'anon' || bucket.kind === 'user')) {
        try {
          if ((await store!.fits(buckets.map((b) => ({ ...b, budget: b.budget + open(b) })), mills)) < 0) wait = 60
        } catch {
          // Can't tell: the reset.
        }
      }
      const kind = bucket?.kind ?? 'global'
      return new Refused(json({ error: OVER_MESSAGES[kind], limit: kind }, 429, h, 0, { 'Retry-After': String(wait) }))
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

    /** The daily buckets a `sku` call by this caller must fit, in a fixed order. */
    const bucketsFor = (sku: Sku): Bucket[] => {
      const l = config.limits
      const list: Bucket[] = [{ key: 'global', budget: l.dailyBudgetMills, kind: 'global' }]
      if (userHash) {
        // A signed-in user spends from their own budget, and from a per-network bucket that only
        // signed-in users share, so anonymous traffic can't use up either of them.
        list.push({ key: `ipu:${ipHash}`, budget: l.signedInIpDailyBudgetMills, kind: 'ip' })
        list.push({ key: `user:${userHash}`, budget: l.userDailyBudgetMills, kind: 'user' })
        return list
      }
      // Anonymous callers together may use only part of the global budget; the rest is kept for
      // signed-in users. Within it: per network, per install, and a smaller allowance of expensive calls.
      list.push({ key: 'anon', budget: Math.floor(l.dailyBudgetMills * (1 - l.signedInReservedShare)), kind: 'anon' })
      list.push({ key: `ip:${ipHash}`, budget: l.ipDailyBudgetMills, kind: 'ip' })
      if (installHash) list.push({ key: `install:${installHash}`, budget: l.installDailyBudgetMills, kind: 'install' })
      if (EXPENSIVE_SKUS.has(sku)) list.push({ key: `anonx:${ipHash}`, budget: l.anonExpensiveDailyMills, kind: 'anonx' })
      return list
    }

    /** Reserves one billed call's cost (`mills`, by default the SKU's list price) right before it's
     *  made. Fails closed. */
    const reserve = async (sku: Sku, mills: number = COST_MILLS[sku]): Promise<Held> => {
      requirePin()
      const buckets = bucketsFor(sku)
      let r: Reservation
      try {
        r = await store!.reserve(buckets, mills, config.limits.dailyBudgetMills)
      } catch (e) {
        console.error('google daily reserve failed', (e as Error).message)
        throw new Refused(unavailable())
      }
      // Sent once a day (Postgres keeps the flag): hook a log alert to it.
      if (r.verdict === 'half') console.warn(`GOOGLE_SPEND_ALERT: today's Google spend passed 50% of $${config.limits.dailyBudgetMills / 1000}`)
      if (r.verdict === 'ok' || r.verdict === 'half') return { day: r.day, keys: buckets.map((b) => b.key), mills }
      throw await overBudget(buckets, r.over ?? 0, mills)
    }

    /** Read-only check that `mills` more would still fit this caller's budgets (as a `sku` call);
     *  reserves nothing. Fails closed. */
    const ensureFits = async (sku: Sku, mills: number = COST_MILLS[sku]): Promise<void> => {
      requirePin()
      const buckets = bucketsFor(sku)
      let over: number
      try {
        over = await store!.fits(buckets, mills)
      } catch (e) {
        console.error('google budget check failed', (e as Error).message)
        throw new Refused(unavailable())
      }
      if (over >= 0) throw await overBudget(buckets, over, mills)
    }

    /** A Google reply's JSON object. An error reply passes its body through; a successful reply
     *  whose body can't be read (cut off, timed out, not JSON) is a 502 that nothing caches. The
     *  call keeps its reservation then, since Google answered 200 and billed it. */
    const replyBody = async (r: Response, list?: 'places' | 'routes', requireId = true): Promise<Record<string, unknown>> => {
      const data = asObject(await r.json().catch(() => undefined))
      // Google leaves the list out when there are no results; when present it must be an array of
      // objects (places also need an id), or the app would cache or trip over a broken entry.
      const entries = data && list ? data[list] : undefined
      // Places need a valid id, unless the caller's mask left `id` out (mobile text/nearby search);
      // an id that is there must still be valid.
      const entryOk = (e: unknown) => {
        const o = asObject(e)
        if (!o) return false
        if (list !== 'places') return true
        return (!requireId && o.id === undefined) || isPlaceId(o.id)
      }
      const shapeOk = !!data && (!list || entries === undefined || (Array.isArray(entries) && entries.every(entryOk)))
      if (r.ok && !shapeOk) throw new Refused(json({ error: 'unreadable Google reply' }, 502, h))
      return data ?? {}
    }

    /**
     * The answer for a Google error reply. Google's own error body is never passed on (it can name
     * the project, the key's restrictions or quota details); the client gets a short error and, for
     * a request Google refused as invalid, Google's status code word (e.g. INVALID_ARGUMENT).
     * - 400 stays 400 and 404 stays 404 (the client's request or id was wrong).
     * - 429 (Google's quota) is a 503 with Retry-After: the proxy is busy, not this caller.
     * - 401/403 mean the server's key was refused: a 502, logged, never shown as a session problem.
     * - Anything else is a 502.
     */
    const upstreamError = (r: Response, data: Record<string, unknown>): Response => {
      const word = asObject(data.error)?.status
      const code = typeof word === 'string' && /^[A-Z_]{1,40}$/.test(word) ? word : undefined
      if (r.status === 400) return json({ error: 'Google refused the request', ...(code ? { code } : {}) }, 400, h)
      if (r.status === 404) return json({ error: 'not found' }, 404, h)
      if (r.status === 429) return json({ error: 'Google is busy. Try again shortly.' }, 503, h, 0, { 'Retry-After': '30' })
      if (r.status === 401 || r.status === 403) console.error(`google: upstream refused the server key (${r.status} ${code ?? ''})`)
      return json({ error: 'Google error' }, 502, h)
    }
    /** A Google reply as the client's response: the body on success, upstreamError otherwise. */
    const relay = async (r: Response, list?: 'places' | 'routes', cacheSeconds = 0, requireId = true): Promise<Response> => {
      const data = await replyBody(r, list, requireId)
      return r.ok ? json(data, 200, h, cacheSeconds) : upstreamError(r, data)
    }

    /** One Google call. `sku` is what it bills; null for the free id-only search. Upstream hosts
     *  are fixed by the callers (never taken from a request). */
    const google = async (target: string, init: RequestInit & { fieldMask?: string; mills?: number }, sku: Sku | null, api: 'maps' | 'gemini' = 'maps'): Promise<Response> => {
      return (await googleHeld(target, init, sku, api)).res
    }
    /** As `google`, also returning what it reserved (null when nothing, or after a refund). */
    const googleHeld = async (target: string, init: RequestInit & { fieldMask?: string; mills?: number }, sku: Sku | null, api: 'maps' | 'gemini' = 'maps'): Promise<{ res: Response; held: Held | null }> => {
      const held = sku ? await reserve(sku, init.mills) : null
      const headers: Record<string, string> = api === 'gemini'
        ? { 'x-goog-api-key': config.geminiKey ?? '', 'Content-Type': 'application/json' }
        : { 'X-Goog-Api-Key': config.googleKey, 'X-Ios-Bundle-Identifier': config.bundleId, 'Content-Type': 'application/json' }
      if (init.fieldMask) headers['X-Goog-FieldMask'] = init.fieldMask
      // Google bills successful calls only, so a reply that is an error gives its reservation back,
      // to the day it was taken from. A call that never answers keeps it: Google may have billed
      // it before the connection dropped.
      // A Google call that hangs is given up after 10 s (Gemini: 30 s); like any call without an
      // answer, it keeps its reservation.
      const { fieldMask: _mask, mills: _mills, ...rest } = init
      const res = await fetchImpl(target, { ...rest, headers, redirect: 'manual', signal: AbortSignal.timeout(api === 'gemini' ? 30_000 : 10_000) })
      if (held && !res.ok) {
        await store!.release(held.keys, held.mills, held.day)
        return { res, held: null }
      }
      return { res, held }
    }

    if (route) {
      // Bus Time is not Google: the Google kill switch and key don't apply to it (it has its own key
      // check below). It still goes through the caller limits.
      if (route !== 'bus') {
        if (config.limits.disabled) return json({ error: 'Google features are paused' }, 503, h, 0, { 'Retry-After': '3600' })
        if (!config.googleKey) return json({ error: 'Service unavailable' }, 500, h)
      }
      if (!store || !config.ipKey) {
        console.error('google limits unavailable: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or GOOGLE_BUCKET_SECRET missing')
        return unavailable()
      }
      // Optional client headers: wrong values are refused rather than ignored, so a client bug shows.
      const install = req.headers.get('x-kova-install')
      if (install !== null && !isInstallId(install)) return json({ error: 'x-kova-install must be a lower-case UUID' }, 400, h)
      const platform = req.headers.get('x-kova-platform')
      if (platform !== null && !isPlatform(platform)) return json({ error: 'x-kova-platform must be ios, android or web' }, 400, h)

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
      } catch (e) {
        console.error('google rate limit failed', (e as Error).message)
        return unavailable()
      }

      // The caller's session: a user access token, or the public key / nothing for anonymous.
      const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]
      const userBearer = bearer && !anonKeys.reduce((ok, k) => safeEqual(bearer, k) || ok, false) ? bearer : null
      // An <img> photo request can't send a token: a valid photo ticket (POST /photo-ticket) names
      // the signed-in user instead (checked here, with no lookup). A stale or bad ticket just means anonymous.
      const ticketUser = route === 'photo' && !userBearer ? await checkPhotoTicket(config.ipKey, url.searchParams.get('t')) : null

      const minute = async (key: string, limit: number): Promise<Response | null> => {
        try {
          if (await store.takeMinute(key, limit)) return null
          return json({ error: 'Too many requests. Try again in a minute.' }, 429, h, 0, { 'Retry-After': '60' })
        } catch (e) {
          console.error('google rate limit failed', (e as Error).message)
          return unavailable()
        }
      }

      // Charge the lookup quota before calling Auth. Verified cached sessions, anonymous callers
      // and local photo tickets use their own network limits and need no Auth lookup.
      if (userBearer) {
        try {
          const known = await verifyUser?.known?.(userBearer)
          if (known === undefined && verifyUser) {
            // A cold Auth lookup is charged to the caller's network, which is only trustworthy once
            // the IP header is pinned: unpinned, forged forwarding headers would give every lookup a
            // fresh bucket. Cached sessions, anonymous calls and the IP probe don't reach here.
            requirePin()
            const refused = await minute(`ipv:${ipHash}`, config.limits.ipLookupsPerMinute)
            if (refused) return refused
          }
          const user = known !== undefined ? known : verifyUser ? await verifyUser(userBearer) : null
          if (!user) return json({ error: 'invalid session' }, 401, h)
          if (!user.anonymous && user.id) userHash = await hmacHex(config.ipKey, `kova-google-user:${user.id}`)
        } catch (e) {
          if (e instanceof Refused) return e.response
          console.error('google: session check failed', (e as Error).message)
          return unavailable()
        }
      }
      if (ticketUser) userHash = ticketUser
      if (userHash) {
        const refused = await minute(`user:${userHash}`, config.limits.perUserPerMinute)
        if (refused) return refused
      }
      // Until GOOGLE_IP_HEADER is pinned the caller picks its own network bucket (forged forwarding
      // headers), so no per-network row is written for it: billed calls are refused then anyway
      // (requirePin), and what is left (validation, cached replies) writes nothing caller-chosen.
      const unpinned = config.requirePinnedIp && !config.ipHeader
      const refused = unpinned ? null : userHash
        ? await minute(`ipu:${ipHash}`, config.limits.signedInIpPerMinute)
        : await minute(`ip:${ipHash}`, config.limits.perIpPerMinute)
      if (refused) return refused
      if (install && !userHash) installHash = await hmacHex(config.ipKey, `kova-google-install:${install}`)
    }

    // Every body is checked before any spend is reserved.
    let body: Record<string, unknown> | null = null
    if (route && req.method === 'POST') {
      const max = route === 'gemini' ? GEMINI_MAX_BODY_BYTES : MAX_BODY_BYTES
      if (Number(req.headers.get('content-length') ?? 0) > max) return json({ error: 'request body too large' }, 413, h)
      const text = await readCapped(req, max)
      if (text === null) return json({ error: 'request body too large' }, 413, h)
      try {
        body = asObject(JSON.parse(text))
      } catch {
        body = null
      }
      if (!body) return json({ error: 'JSON object body required' }, 400, h)
    }
    const b = body ?? {}

    try {
      if (route === 'bus') {
        const busKey = config.busTimeKey
        const noBuses = (status: number, retryAfter: number) => json({ error: 'bus times unavailable' }, status, h, 0, { 'Retry-After': String(retryAfter) })
        if (!busKey) return noBuses(503, 3600)
        const parsed = parseBusRequest(b)
        if (typeof parsed === 'string') return json({ error: parsed }, 400, h)
        requirePin()
        // A daily allowance per network as well as the minute limit, so one script can't use the
        // server's MTA key all day. Counted on its own bucket (one per request), never Google spend.
        let busDay: Reservation
        try {
          busDay = await store!.reserve([{ key: `bus:${ipHash}`, budget: config.limits.busIpDaily, kind: 'bus' }], 1, config.limits.dailyBudgetMills)
        } catch (e) {
          console.error('google: bus allowance check failed', (e as Error).message)
          return unavailable()
        }
        if (busDay.verdict === 'over') throw await overBudget([{ key: `bus:${ipHash}`, budget: config.limits.busIpDaily, kind: 'bus' }], 0, 1)
        const key = `${parsed.operator}|${parsed.line}|${parsed.stopId}|${parsed.maxVisits}`
        let known = freshBus(key)
        while (!known) {
          let pending = busPending.get(key)
          if (!pending) {
            // Published before anything is awaited, so identical requests share it.
            pending = fetchBus(parsed, busKey, key, ipHash).finally(() => busPending.delete(key))
            busPending.set(key, pending)
          }
          const answer = await pending
          if (answer === 'unavailable') return unavailable()
          if (answer === 'busy') return noBuses(503, 60)
          if (answer === 'over') return noBuses(503, secondsToUtcMidnight())
          if ('overShare' in answer) {
            if (answer.overShare === ipHash) return json({ error: 'Too many requests. Try again in a minute.' }, 429, h, 0, { 'Retry-After': '60' })
            known = freshBus(key) // another network was refused, not this one: ask on this one's share
          } else known = answer
        }
        if (!known.body) return noBuses(502, 30)
        // Only for what is left of the 30 s, so the caller's own cache can't add another 30.
        return json(known.body, 200, h, Math.max(0, Math.floor((known.until - performance.now()) / 1000)))
      }

      if (route === 'ticket') {
        if (!userHash) return json({ error: 'sign in required' }, 403, h)
        const now = new Date()
        const { window, endsAt } = ticketWindow(now)
        // secondsLeft lets the browser schedule its renewal on its own clock, whatever its date says.
        const secondsLeft = Math.max(1, Math.ceil((endsAt.getTime() - now.getTime()) / 1000))
        return json({ ticket: await photoTicket(config.ipKey, userHash, window), window, expiresAt: endsAt.toISOString(), secondsLeft }, 200, h)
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
          if (!r.ok) throw new Refused(upstreamError(r, data))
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
        if (!r.ok) return upstreamError(r, place)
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
        if (!r.ok) return upstreamError(r, data)
        if (!isGooglePhotoUrl(data.photoUri)) return json({ error: 'unreadable Google reply' }, 502, h)
        // The redirect is the same for every caller. It names the allowed origin (never `*`), and
        // with a single allowed origin (production) it isn't varied by Origin, so a page's CORS
        // load and a plain retry may share one cached redirect.
        const redirectHeaders: Record<string, string> = { ...h }
        if (config.origins.length === 1) delete redirectHeaders.Vary
        return new Response(null, { status: 302, headers: { ...redirectHeaders, Location: data.photoUri, 'Cache-Control': 'private, max-age=86400', 'Referrer-Policy': 'no-referrer' } })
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
        return await relay(r, 'places', 900)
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
        return await relay(r, 'places', 1800)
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
        return await relay(r, 'routes')
      }

      // iOS and Android: the request is rebuilt from the allowed fields (requests.ts).
      const builders: Partial<Record<Route, (b: Record<string, unknown>) => BuildResult>> = {
        autocomplete: buildAutocomplete,
        textsearch: buildTextSearch,
        nearbysearch: buildNearbySearch,
        details: buildDetails,
        routes: buildRoutes,
        gemini: (body) => buildGemini(body, config.gemini?.models ?? [], config.gemini?.maxOutputTokens ?? 1024, config.gemini?.maxThinkingTokens ?? 8192),
      }
      const build = route ? builders[route] : undefined
      if (build) {
        const built = build(b)
        if (!built.ok) return json({ error: built.error }, 400, h)
        if (built.sku && SIGNED_IN_ONLY_SKUS.has(built.sku) && !userHash) return json({ error: 'sign in required' }, 403, h)
        if (built.api === 'gemini' && !config.geminiKey) return json({ error: 'Service unavailable' }, 500, h)
        // The free id-only search still stops once this caller's budgets are used up.
        if (!built.sku) await ensureFits('textPro', 1)
        if (built.api === 'gemini') {
          const price = config.gemini?.pricing[String(b.model)]
          if (!price || built.maxOutputTokens === undefined) return json({ error: 'model not allowed' }, 400, h)
          const maxMills = geminiMaxMills(price, built.maxOutputTokens, new TextEncoder().encode(built.body ?? '').length)
          if (maxMills > MAX_RESERVATION_MILLS) {
            console.error('google: Gemini pricing exceeds supported reservation size')
            return unavailable()
          }
          // Counted as in flight from just before it is reserved until it settles.
          const flightKeys = bucketsFor(built.sku ?? 'gemini').map((x) => x.key)
          addInFlight(flightKeys, maxMills)
          ownInFlight = maxMills
          let r: Response
          let held: Held | null
          let data: Record<string, unknown>
          try {
            ;({ res: r, held } = await googleHeld(built.target, { method: built.method, body: built.body, mills: maxMills }, built.sku, built.api))
            data = await replyBody(r)
          } finally {
            addInFlight(flightKeys, -maxMills)
          }
          if (held) {
            // The reservation is an upper bound; settle it from the reported usage. If Google
            // reports more, record the difference. Settling never costs the caller the answer
            // Google already billed: a failure is logged (the reservation then stays as spend).
            const used = geminiUsedMills(price, data.usageMetadata)
            try {
              if (used !== null && used < held.mills) await store!.release(held.keys, held.mills - used, held.day)
              if (used !== null && used > held.mills) {
                console.error('GOOGLE_SPEND_ALERT: Gemini reported usage above its token limits')
                await store!.charge(held.keys, used - held.mills, held.day)
              }
            } catch (e) {
              console.error(`GOOGLE_SPEND_ALERT: could not settle a Gemini reservation (${used ?? 'unknown'} used of ${held.mills} mills held)`, (e as Error).message)
            }
          }
          if (r.ok) return json(data, 200, h)
          // Gemini sheds load with an empty 404 as well as 429/503 (the model name was already
          // checked against the allowlist): busy, so the app tries its next model.
          if (r.status === 404 || r.status === 503) return json({ error: 'Gemini is busy. Try again shortly.' }, 503, h, 0, { 'Retry-After': '30' })
          return upstreamError(r, data)
        }
        const r = await google(built.target, { method: built.method, body: built.body, fieldMask: built.fieldMask }, built.sku, built.api)
        return await relay(r, built.list, 0, built.fieldMask?.split(',').includes('places.id') ?? true)
      }

      return json({ error: 'not found' }, 404, h)
    } catch (e) {
      if (e instanceof Refused) return e.response
      // A timeout or dropped connection to Google, or a bug: logged here, never shown to the caller.
      console.error('google: request failed', (e as Error).name, (e as Error).message)
      if ((e as Error).name === 'TimeoutError' || e instanceof TypeError) return json({ error: 'Google did not answer' }, 504, h)
      return json({ error: 'internal error' }, 500, h)
    }
  }
}
