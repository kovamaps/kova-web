// MTA Bus Time (SIRI stop monitoring) for the iOS and Android apps, so they ship without the MTA
// key. Not a Google call: free, no spend budget, but the key has a request quota, so callers
// pass the same minute limits as Google routes and each stop/line answer is shared for 30 s.
// Contract: docs/google-proxy.md → "POST /mta/bus-arrivals".

import { asObject, isLatLng } from './policy.ts'

export const BUS_TIME_URL = 'https://bustime.mta.info/api/siri/stop-monitoring.json'
/** How long one stop/line answer is shared between callers (Bus Time updates about every 30 s). */
export const BUS_CACHE_MS = 30_000
/** How long a failed call answers for its stop/line, so an outage isn't met with a call per request. */
export const BUS_FAILURE_CACHE_MS = 10_000

/** MTA's two bus operators, as Bus Time namespaces line ids. */
const OPERATORS = ['MTA NYCT', 'MTABC'] as const
export type BusOperator = (typeof OPERATORS)[number]

export interface BusRequest {
  line: string
  stopId: string
  operator: BusOperator
  maxVisits: number
}

/** The app's request ({ line, stopId, operator?, maxVisits? }), or an error message. */
export function parseBusRequest(b: Record<string, unknown>): BusRequest | string {
  const extra = Object.keys(b).find((k) => !['line', 'stopId', 'operator', 'maxVisits'].includes(k))
  if (extra !== undefined) return `unknown field ${extra}`
  // Route names: M15, M15+, Bx12+, Q44+, S79+, BM1, SIM1C, X27, B44+ …
  // Bus Time knows Select Bus Service as "M15+"; the apps' bundled stops say "M15-SBS", which it
  // answers with "No such route".
  const line = typeof b.line === 'string' ? b.line.replace(/-SBS$/, '+') : ''
  if (!/^[A-Za-z]{1,4}[0-9]{1,3}[A-Za-z]?\+?$/.test(line)) return 'line must be a bus route like M15 or Bx12+'
  // Bus Time stop codes are numbers; the namespaced form (MTA_308209) is accepted too.
  const stop = typeof b.stopId === 'string' ? /^(?:MTA_)?([0-9]{1,9})$/.exec(b.stopId)?.[1] : undefined
  if (!stop) return 'stopId must be a Bus Time stop code'
  const operator = b.operator ?? 'MTA NYCT'
  if (!OPERATORS.includes(operator as BusOperator)) return 'operator must be MTA NYCT or MTABC'
  const maxVisits = b.maxVisits ?? 4
  if (typeof maxVisits !== 'number' || !Number.isInteger(maxVisits) || maxVisits < 1 || maxVisits > 10) return 'maxVisits must be 1-10'
  return { line, stopId: stop, operator: operator as BusOperator, maxVisits }
}

/** Whether any text in a reply holds the key, as it is or URL-encoded in any way (all of it or
 *  part, either case of escape, once or several times over). Letter case is ignored: refusing too much is the safe side. */
export function quotesKey(body: unknown, key: string): boolean {
  // As UTF-8 bytes, one character each, which is what percent escapes stand for.
  const plain = (s: string) => Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join('').replaceAll('+', ' ').toLowerCase()
  const decoded = (s: string) => s.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  const wanted = plain(key)
  const inText = (s: string): boolean => {
    if (s.includes(wanted)) return true
    const next = decoded(s).replaceAll('+', ' ').toLowerCase()
    return next !== s && inText(next) // each round is shorter, so this ends
  }
  const holds = (v: unknown): boolean => typeof v === 'string'
    ? inText(plain(v))
    : !!v && typeof v === 'object' && Object.values(v).some(holds)
  return holds(body)
}

/** The Bus Time URL for a request. The key is added last and never logged or returned. */
export function busTimeUrl(r: BusRequest, key: string): string {
  const q = new URLSearchParams({
    key,
    version: '2',
    MonitoringRef: r.stopId,
    LineRef: `${r.operator}_${r.line}`,
    MaximumStopVisits: String(r.maxVisits),
  })
  return `${BUS_TIME_URL}?${q}`
}

/** A usable string: not empty, not too long, and whole Unicode (Swift refuses a reply with half a character). */
const str = (v: unknown, max = 40) => (typeof v === 'string' && v && v.length <= max && v.isWellFormed() ? v : undefined)
const stopCount = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1000 ? v : undefined)
/** A SIRI value sent as a string or as a list of them (v1 and v2 differ), kept as it came. */
const text = (v: unknown, max = 200) => {
  if (!Array.isArray(v)) return str(v, max)
  const list = v.slice(0, 10).filter((s) => str(s, max) !== undefined)
  return list.length ? list : undefined
}
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
/** The object without its undefined fields. */
const defined = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))

/** One stop visit cut down to what the apps read; null when it has neither a time nor a place. */
function trimVisit(v: unknown): Record<string, unknown> | null {
  const visit = asObject(v)
  const journey = asObject(visit?.MonitoredVehicleJourney)
  if (!visit || !journey) return null
  const call = asObject(journey.MonitoredCall) ?? {}
  const expected = str(call.ExpectedArrivalTime)
  const aimed = str(call.AimedArrivalTime)
  const at = asObject(journey.VehicleLocation)
  const place = at && { latitude: at.Latitude, longitude: at.Longitude }
  const location = isLatLng(place) ? { Latitude: place.latitude, Longitude: place.longitude } : undefined
  if (!expected && !aimed && !location) return null
  // Bus Time v2 counts stops in NumberOfStopsAway, v1 in the extensions. Sent as both, since app
  // builds that came before live positions read only the extensions.
  const stopsAway = stopCount(asObject(asObject(call.Extensions)?.Distances)?.StopsFromCall) ?? stopCount(call.NumberOfStopsAway)
  return defined({
    RecordedAtTime: str(visit.RecordedAtTime),
    MonitoredVehicleJourney: defined({
      PublishedLineName: text(journey.PublishedLineName),
      DirectionRef: journey.DirectionRef === '0' || journey.DirectionRef === '1' ? journey.DirectionRef : undefined,
      OriginRef: str(journey.OriginRef),
      DestinationRef: str(journey.DestinationRef),
      DestinationName: text(journey.DestinationName),
      Monitored: typeof journey.Monitored === 'boolean' ? journey.Monitored : undefined,
      VehicleRef: str(journey.VehicleRef),
      VehicleLocation: location,
      // Degrees anticlockwise from east, as Bus Time counts them. The apps convert it.
      Bearing: Number.isFinite(journey.Bearing) ? journey.Bearing : undefined,
      ProgressStatus: text(journey.ProgressStatus),
      MonitoredCall: defined({
        ExpectedArrivalTime: expected,
        AimedArrivalTime: aimed,
        NumberOfStopsAway: stopsAway,
        Extensions: stopsAway === undefined ? undefined : { Distances: { StopsFromCall: stopsAway } },
      }),
    }),
  })
}

/** Bus Time's complaint about a stop or line, with only its texts. */
function trimError(e: unknown): Record<string, unknown> | undefined {
  const condition = asObject(e)
  if (!condition) return undefined
  const errorText = str(asObject(condition.OtherError)?.ErrorText, 200)
  return defined({ OtherError: errorText === undefined ? undefined : { ErrorText: errorText }, Description: str(condition.Description, 200) })
}

/**
 * Bus Time's reply cut down to what the apps read, in the same SIRI names and nesting (so an
 * app's existing parser keeps working): each visit's times, stops away and vehicle. A field Bus
 * Time leaves out, or sends in another shape, is left out. Null when the body isn't SIRI stop
 * monitoring at all.
 */
export function trimBusReply(data: unknown): Record<string, unknown> | null {
  const delivery = asObject(asObject(asObject(data)?.Siri)?.ServiceDelivery)
  if (!delivery) return null
  const monitoring = delivery.StopMonitoringDelivery
  if (monitoring !== undefined && !Array.isArray(monitoring)) return null
  let room = 10
  const deliveries = list(monitoring).flatMap((m) => {
    const one = asObject(m)
    if (!one) return []
    const visits = list(one.MonitoredStopVisit).slice(0, room)
    room -= visits.length
    return [defined({
      ResponseTimestamp: str(one.ResponseTimestamp),
      ErrorCondition: trimError(one.ErrorCondition),
      MonitoredStopVisit: visits.flatMap((v) => trimVisit(v) ?? []),
    })]
  })
  return { Siri: { ServiceDelivery: defined({
    ResponseTimestamp: str(delivery.ResponseTimestamp),
    StopMonitoringDelivery: deliveries.length ? deliveries : [{ MonitoredStopVisit: [] }],
  }) } }
}
