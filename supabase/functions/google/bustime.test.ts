import { describe, expect, it } from 'vitest'
import { busTimeUrl, parseBusRequest, quotesKey, trimBusReply } from './bustime'
import bustimeM15 from './fixtures/bustime-m15.json'
import busArrivalsM15 from './fixtures/bus-arrivals-m15.json'

describe('MTA Bus Time requests', () => {
  it('accepts the shapes the apps send', () => {
    expect(parseBusRequest({ line: 'M15+', stopId: '308209' })).toEqual({ line: 'M15+', stopId: '308209', operator: 'MTA NYCT', maxVisits: 4 })
    expect(parseBusRequest({ line: 'Bx12+', stopId: 'MTA_100002', operator: 'MTABC', maxVisits: 2 })).toEqual({ line: 'Bx12+', stopId: '100002', operator: 'MTABC', maxVisits: 2 })
    expect(typeof parseBusRequest({ line: 'SIM1C', stopId: '1' })).toBe('object')
  })
  it('asks for Select Bus Service by Bus Time’s name', () => {
    expect(parseBusRequest({ line: 'M15-SBS', stopId: '1' })).toMatchObject({ line: 'M15+' })
    expect(parseBusRequest({ line: 'M14A-SBS', stopId: '1' })).toMatchObject({ line: 'M14A+' })
    expect(typeof parseBusRequest({ line: 'M15+-SBS', stopId: '1' })).toBe('string')
  })
  it('refuses anything that could change the upstream query', () => {
    for (const bad of [
      { line: 'M15&key=x', stopId: '1' }, { line: 'M15', stopId: '1&LineRef=x' }, { line: '', stopId: '1' },
      { line: 'M15', stopId: 'MTA_abc' }, { line: 'M15', stopId: '1', operator: 'NJT' }, { line: 'M15', stopId: '1', maxVisits: 50 },
      { line: 'M15', stopId: '1', key: 'mine' }, { line: 'M15', stopId: '1', '': 0 }, { line: 42, stopId: '1' },
    ]) expect(typeof parseBusRequest(bad as Record<string, unknown>)).toBe('string')
  })
  it('sends the plus of a Select Bus line encoded, since a bare one is read as a space', () => {
    expect(busTimeUrl({ line: 'M15+', stopId: '308209', operator: 'MTA NYCT', maxVisits: 4 }, 'k')).toContain('LineRef=MTA+NYCT_M15%2B&')
  })
})

describe('MTA Bus Time replies', () => {
  const T = '2026-12-31T01:05:47.640-05:00'
  const reply = (...visits: unknown[]) => ({ Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: visits }] } } })
  const trimmed = (...visits: unknown[]) => {
    const out = trimBusReply(reply(...visits)) as { Siri: { ServiceDelivery: { StopMonitoringDelivery: { MonitoredStopVisit: Record<string, unknown>[] }[] } } }
    return out.Siri.ServiceDelivery.StopMonitoringDelivery[0].MonitoredStopVisit
  }
  const journey = (fields: Record<string, unknown>) => ({ MonitoredVehicleJourney: { MonitoredCall: { ExpectedArrivalTime: T }, ...fields } })

  it('a recorded M15 reply keeps every bus’s vehicle data under Bus Time’s own names', () => {
    expect(trimBusReply(bustimeM15)).toEqual(busArrivalsM15)
    const recorded = bustimeM15.Siri.ServiceDelivery.StopMonitoringDelivery[0].MonitoredStopVisit
    const sent = busArrivalsM15.Siri.ServiceDelivery.StopMonitoringDelivery[0].MonitoredStopVisit
    expect(sent).toHaveLength(recorded.length)
    // Whatever is sent is exactly what Bus Time said: the bearing is not converted.
    sent.forEach((v, i) => {
      const { MonitoredCall: { Extensions: _mirrored, ...call }, ...bus } = v.MonitoredVehicleJourney
      expect(recorded[i]).toMatchObject({ RecordedAtTime: v.RecordedAtTime, MonitoredVehicleJourney: { ...bus, MonitoredCall: call } })
      expect(Object.keys(bus)).toEqual(expect.arrayContaining(['VehicleRef', 'VehicleLocation', 'Bearing', 'Monitored', 'DirectionRef']))
    })
  })
  it('keeps ProgressStatus as sent, a list or a string', () => {
    const status = (ProgressStatus: unknown) => (trimmed(journey({ ProgressStatus }))[0].MonitoredVehicleJourney as Record<string, unknown>).ProgressStatus
    expect(status(['prevTrip'])).toEqual(['prevTrip'])
    expect(status('layover')).toBe('layover')
    expect(status('prevTrip,layover')).toBe('prevTrip,layover')
    expect(status(['layover,prevTrip'])).toEqual(['layover,prevTrip'])
    for (const none of [undefined, null, [], 7]) expect(status(none)).toBeUndefined()
  })
  it('leaves out what a visit lacks or sends in another shape, and keeps the rest', () => {
    const bare = [{ MonitoredVehicleJourney: { MonitoredCall: { ExpectedArrivalTime: T } } }]
    expect(trimmed(journey({}))).toEqual(bare)
    expect(trimmed(journey({ VehicleRef: 7, VehicleLocation: { Latitude: 40.7 }, Bearing: null, Monitored: 'true', DirectionRef: 0 }))).toEqual(bare)
    expect(trimmed(journey({ VehicleLocation: { Latitude: '40.7', Longitude: -73.9 } }))).toEqual(bare)
    expect(trimmed(journey({ Bearing: 0, Monitored: false, DirectionRef: '0' }))[0]).toEqual({
      MonitoredVehicleJourney: { Bearing: 0, Monitored: false, DirectionRef: '0', MonitoredCall: { ExpectedArrivalTime: T } },
    })
  })
  it('drops values that would spoil the rest for the apps: empty or broken text, a direction that isn’t one', () => {
    const AimedArrivalTime = T
    for (const ExpectedArrivalTime of ['', '\ud800']) {
      expect(trimmed({ MonitoredVehicleJourney: { DirectionRef: '2', DestinationName: ['', '\ud800'], MonitoredCall: { ExpectedArrivalTime, AimedArrivalTime } } }))
        .toEqual([{ MonitoredVehicleJourney: { MonitoredCall: { AimedArrivalTime } } }])
    }
  })
  it('keeps a bus with a place but no time, and drops a visit with neither', () => {
    const VehicleLocation = { Latitude: 40.7, Longitude: -73.9 }
    expect(trimmed({ MonitoredVehicleJourney: { VehicleLocation } }, { MonitoredVehicleJourney: { VehicleRef: 'x' } }, {}, null))
      .toEqual([{ MonitoredVehicleJourney: { VehicleLocation, MonitoredCall: {} } }])
  })
  it('sends stops away where v2 and v1 put it, whichever Bus Time used', () => {
    const both = { ExpectedArrivalTime: T, NumberOfStopsAway: 0, Extensions: { Distances: { StopsFromCall: 0 } } }
    for (const call of [{ NumberOfStopsAway: 0 }, { Extensions: { Distances: { StopsFromCall: 0, PresentableDistance: 'at stop' } } }, { NumberOfStopsAway: 0, Extensions: { Distances: { StopsFromCall: '0' } } }]) {
      expect(trimmed({ MonitoredVehicleJourney: { MonitoredCall: { ExpectedArrivalTime: T, ...call } } })).toEqual([{ MonitoredVehicleJourney: { MonitoredCall: both } }])
    }
  })
  it('passes on Bus Time’s complaint about a line', () => {
    const ErrorCondition = { OtherError: { ErrorText: 'No such route: MTA NYCT_M999.' }, Description: 'No such route: MTA NYCT_M999.' }
    expect(trimBusReply({ Siri: { ServiceDelivery: { ResponseTimestamp: T, StopMonitoringDelivery: [{ ResponseTimestamp: T, ErrorCondition, ValidUntil: T }] } } }))
      .toEqual({ Siri: { ServiceDelivery: { ResponseTimestamp: T, StopMonitoringDelivery: [{ ResponseTimestamp: T, ErrorCondition, MonitoredStopVisit: [] }] } } })
  })
  it('finds the key in a reply however it is written', () => {
    const key = 'a"b+/= c'
    for (const k of [key, encodeURIComponent(key), 'a%22b%2B%2F%3D+c', 'a%22b%2b%2f%3d+c', 'a"b+%2F= c']) expect(quotesKey({ a: [`x ${k} y`] }, key)).toBe(true)
    expect(quotesKey({ a: 'x a%2541 y' }, 'a%41')).toBe(true)
    const twice = encodeURIComponent(encodeURIComponent(key))
    for (const k of [twice, encodeURIComponent(twice)]) expect(quotesKey({ a: `x ${k} y` }, key)).toBe(true)
    expect(quotesKey({ a: '100%25 %zz %2525' }, key)).toBe(false)
    for (const k of ['faké+/= x', 'fak%C3%A9%2B%2F%3D+x', 'faké%2b/= x']) expect(quotesKey({ a: k }, 'faké+/= x')).toBe(true)
    expect(quotesKey(busArrivalsM15, key)).toBe(false)
  })
  it('a stop with no buses is an empty list; a body that isn’t SIRI is null', () => {
    expect(trimBusReply({ Siri: { ServiceDelivery: {} } })).toEqual(reply())
    expect(trimBusReply({ error: 'bad key' })).toBeNull()
    expect(trimBusReply('<html>')).toBeNull()
  })
})
