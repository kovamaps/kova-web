import { describe, expect, it } from 'vitest'
import { PLAIN, KNOWN, OFFICIAL, buildTransit, colourOf, parseMTA, simplify, type RouteElement } from './transitBuild'
import { decodePolyline } from './polyline'

const box = { south: 40, west: -74, north: 41, east: -73 }
const city = { id: 'x', name: 'X', box, osmBase: '2026-12-24T00:00:00Z' }
let id = 1
const track = (lat: number, from = -73.6, to = -73.5): RouteElement => ({ type: 'way', id: id++, geometry: [{ lat, lon: from }, { lat, lon: to }] })
const stop = (name: string, lat: number, lon: number): RouteElement => ({ type: 'node', id: id++, lat, lon, tags: { name } })
const route = (tags: Record<string, string>, ways: RouteElement[], stops: RouteElement[] = []): RouteElement =>
  ({ type: 'relation', id: id++, tags: { type: 'route', ...tags }, members: [...ways.map((w) => ({ type: 'way', ref: w.id, role: '' })), ...stops.map((s) => ({ type: 'node', ref: s.id, role: 'stop' }))] }) as RouteElement

describe('a city\'s lines', () => {
  it('two directions and an express of one colour are one line, with every service on it', () => {
    const out = track(40.5), back = track(40.5001)
    const c = buildTransit([out, back, route({ route: 'subway', ref: 'A', colour: '#0062CF' }, [out]), route({ route: 'subway', ref: 'A', colour: '#0062CF' }, [back]), route({ route: 'subway', ref: '<C>', colour: '#0062CF' }, [out])], city)
    expect(c.lines).toHaveLength(1)
    expect(c.lines[0]).toMatchObject({ colour: '#0062cf', refs: ['A', 'C'], rank: 0, of: 1 })
  })
  it('two colours on one corridor run side by side, both drawn the same way', () => {
    const a = track(40.5), b = track(40.5001, -73.5, -73.6)
    const { lines } = buildTransit([a, b, route({ route: 'subway', ref: 'B', colour: 'orange' }, [a]), route({ route: 'subway', ref: 'N', colour: 'yellow' }, [b])], city)
    expect(lines.map((l) => [l.rank, l.of]).sort()).toEqual([[0, 2], [1, 2]])
    const east = lines.map((l) => { const p = decodePolyline(l.path); return p[p.length - 1][0] > p[0][0] })
    expect(east[0]).toBe(east[1])
  })
  it('a variant with no colour takes its line\'s', () => {
    const a = track(40.5)
    expect(buildTransit([a, route({ route: 'subway', ref: 'C' }, [a]), route({ route: 'subway', ref: 'C', colour: '#00aa55' }, [a])], city).lines.map((l) => l.colour)).toEqual(['#00aa55'])
  })
  it('trams and ferries with no colour of their own wear their operator\'s', () => {
    const colourFor = (tags: Record<string, string>) => { const a = track(40.5); return buildTransit([a, route(tags, [a])], city).lines[0].colour }
    expect(colourFor({ route: 'tram', network: 'Stadsvervoer Amsterdam', ref: '2', colour: '#123456' })).toBe('#3aaa35')
    expect(colourFor({ route: 'tram', network: 'STIBM', operator: 'ATM', ref: '14' })).toBe('#00abe4')
    expect(colourFor({ route: 'tram', network: 'HSL', ref: '4' })).toBe('#00985f')
    expect(colourFor({ route: 'ferry', network: 'Translink', ref: 'SeaBus', colour: 'brown' })).toBe('#746661')
    expect(colourFor({ route: 'ferry', operator: 'Transtejo', name: 'Cacilhas - Cais do Sodré' })).toBe('#fab900')
    expect(colourFor({ route: 'ferry', network: 'BKK', ref: 'D14' })).toBe('#d0033f')
    expect(colourFor({ route: 'train', network: 'SEPTA', name: 'Airport Line' })).toBe('#4f758b')
    expect(colourFor({ route: 'train', operator: 'Iarnród Éireann', name: 'DART: Howth - Greystones' })).toBe('#00bb00')
    expect(colourFor({ route: 'train', operator: 'Iarnród Éireann', network: 'Commuter', ref: 'NC (SB)' })).toBe('#00a550')
    expect(colourFor({ route: 'ferry', operator: 'San Francisco Bay Ferry', name: 'Vallejo Ferry' })).toBe('#008c99')
    expect(colourFor({ route: 'ferry', ref: 'PH-HT-M' })).toBe('#ff0000')
    expect(colourFor({ route: 'ferry', operator: 'San Francisco Bay Ferry', name: 'Oakland Alameda Water Shuttle' })).toBe('#ffd400')
    // A colour mapped on the route itself still wins, and a company that publishes none stays plain.
    expect(colourFor({ route: 'tram', network: 'HSL', ref: '14', colour: '#00ff00' })).toBe('#00ff00')
    expect(colourFor({ route: 'ferry', operator: 'Golden Gate Ferry', name: 'Sausalito' })).toBe(colourFor({ route: 'ferry', name: 'Nobody\'s' }))
  })
  it('Milan\'s trams wear ATM\'s blue whatever a mapper gives them, and nobody else\'s do', () => {
    const colours = (id: string, tags: Record<string, string>) => { const a = track(40.5), c = buildTransit([a, route(tags, [a])], { ...city, id }); return [c.lines[0].colour, c.colours[c.lines[0].colour]] }
    for (const who of [{ network: 'STIBM' }, { network: 'STIBM', operator: 'ATM' }, { operator: 'Azienda Trasporti Milanesi' }, { network: 'ATM' }] as Record<string, string>[]) {
      expect(colours('milan', { route: 'tram', ref: '14', colour: '#ff6600', ...who }), JSON.stringify(who)).toEqual(['#00abe4', ['operator']])
    }
    // Its metro keeps its lines' colours, and Barcelona's transport authority is an ATM too.
    expect(colours('milan', { route: 'subway', network: 'STIBM', operator: 'ATM', ref: 'M1', colour: '#ee2e24' })[0]).toBe('#ee2e24')
    expect(colours('barcelona', { route: 'tram', network: 'ATM', ref: 'T1', colour: '#007165' })[0]).toBe('#007165')
  })
  it('a New Orleans streetcar mapped without its network is RTA\'s, whatever colour it was given', () => {
    const colour = (id: string, tags: Record<string, string>) => { const a = track(40.5), c = buildTransit([a, route({ route: 'tram', ...tags }, [a])], { ...city, id }); return [c.lines[0].colour, c.colours[c.lines[0].colour]] }
    expect(colour('neworleans', { ref: '49', colour: '#5C2E86' })).toEqual(['#0174f3', ['operator']])
    expect(colour('neworleans', { ref: '46', name: 'NORTA 46 westbound' })).toEqual(['#c146c1', ['operator']])
    expect(colour('dallas', { ref: '49', colour: '#5C2E86' })[0]).toBe('#5c2e86')
  })
  it('operators\' own maps and feeds colour what the mappers left plain, and night-only trams stay out', () => {
    const a = track(40.5), lines = (tags: Record<string, string>) => buildTransit([a, route(tags, [a])], city).lines.map((l) => l.colour)
    expect(lines({ route: 'tram', network: 'MARTA', name: 'Atlanta Streetcar' })).toEqual(['#6abbcc'])
    expect(lines({ route: 'tram', network: 'ترام دبي', ref: 'T1' })).toEqual(['#e36a2a'])
    expect(lines({ route: 'light_rail', network: 'O-Train', ref: '2' })).toEqual(['#508128'])
    expect(lines({ route: 'tram', network: 'Pražská integrovaná doprava', ref: '9' })).toEqual(['#7a0603'])
    expect(lines({ route: 'tram', network: 'Pražská integrovaná doprava', ref: '97' })).toEqual([])
    expect(lines({ route: 'subway', ref: 'N9', by_night: 'only' })).toEqual([])
  })
  it('ships abroad, sightseeing cruises and named stretches of track are no city line', () => {
    const a = track(40.5), refs = (tags: Record<string, string>, ...more: Record<string, string>[]) => buildTransit([a, route(tags, [a]), ...more.map((t) => route(t, [a]))], city).lines.map((l) => l.refs)
    expect(refs({ route: 'ferry', operator: 'Viking Line', name: 'Helsinki - Tallinn' })).toEqual([])
    const abroad: Record<string, string>[] = [{ operator: 'Grimaldi Lines' }, { name: 'Barcelona - Palma' }, { operator: 'Twin City Liner' }, { operator: 'Victoria Clipper' }, { operator: 'Cotai Water Jet' }, { name: '香港機場 - 澳門 (氹仔) Hong Kong Airport - Macau (Taipa)' }, { name: '深圳蛇口 - 桂山' }, { operator: '東海汽船' }, { network: 'e-road', ref: 'E 20' }]
    for (const t of abroad) expect(refs({ route: 'ferry', ...t }), JSON.stringify(t)).toEqual([])
    const local: Record<string, string>[] = [{ name: '長洲至中環 Cheung Chau - Central' }, { operator: 'Alsa', name: 'Bus Nàutic' }, { network: 'Waxholmsbolaget', ref: '12' }]
    for (const t of local) expect(refs({ route: 'ferry', ...t }), JSON.stringify(t)).toHaveLength(1)
    expect(refs({ route: 'subway', name: 'Line C construction' })).toEqual([])
    expect(refs({ route: 'ferry', operator: 'Suomenlinnan Liikenne Oy', name: 'Suomenlinna' })).toHaveLength(1)
    expect(refs({ route: 'subway', network: 'Ruter', name: 'Fornebubanen' })).toEqual([])
    expect(refs({ route: 'subway', network: 'Ruter', name: 'T-bane 4', ref: '4' })).toEqual([['4']])
    expect(refs({ route: 'train', name: 'Tren Santiago-Batuco (proyectado)' })).toEqual([])
    expect(refs({ route: 'subway', name: 'Línea A', start_date: '2932-12' })).toEqual([])
    expect(refs({ route: 'train', network: 'Taiwan Railway', ref: '1112' }, { route: 'train', network: 'Taiwan Railway', ref: '1121' })).toEqual([[]])
    // A Melbourne through train goes by the end that has trains of its own.
    expect(refs({ route: 'train', network: 'PTV', ref: 'WFY=>CBE' }, { route: 'train', network: 'PTV', ref: 'CBE' })).toEqual([['CBE']])
  })
  it('only an operator\'s own colour goes over one OpenStreetMap has', () => {
    const track1 = track(40.5)
    for (const lines of Object.values(OFFICIAL)) for (const colour of Object.values(lines)) expect(colour).toMatch(/^#[0-9A-F]{6}$/i)
    // The trams of Milan, Amsterdam and Helsinki are their operators' word, not Wikipedia's or Wikidata's.
    const whose = (network: string) => KNOWN.find(([mode, who]) => mode === 'tram' && who.test(network))?.[4]
    expect([whose('STIBM'), whose('HSL'), whose('ZTM Warszawa')]).toEqual(['operator', 'operator', 'community'])
    expect(Object.keys(OFFICIAL['Stadsvervoer Amsterdam'])).toHaveLength(16)
    for (const [, , , colour, source] of KNOWN) { expect(colour).toMatch(/^#[0-9A-F]{6}$/); expect(['gtfs', 'operator', 'community', 'wikipedia', 'wikidata']).toContain(source) }
    // Nobody but a Wikipedia editor gives Toronto's ferries a colour.
    const line = (tags: Record<string, string>) => buildTransit([track1, route(tags, [track1])], city).lines[0].colour
    expect(line({ route: 'ferry', operator: 'City of Toronto', name: 'Centre Island' })).toBe(PLAIN.ferry)
  })
  it('intercity trains are not a city\'s transit', () => {
    const a = track(40.5)
    expect(buildTransit([a, route({ route: 'train', network: 'Amtrak', ref: 'NER' }, [a])], city).lines).toEqual([])
  })
  it('stops of one name close together are one station', () => {
    const a = track(40.5), s = [stop('Main Street', 40.5, -73.55), stop('Main St', 40.5005, -73.55), stop('Main St', 40.6, -73.55)]
    const c = buildTransit([a, ...s, route({ route: 'subway', ref: 'A', colour: 'red' }, [a], s)], city)
    expect(c.stations.map((x) => x.lines.length)).toEqual([1, 1])
  })
  it('a station is one, whatever order its platforms come in and whoever lists it', () => {
    const a = track(40.5), far = (m: number) => -73.55 + m / 84_650
    // 0, 400 and 200 m along: the third stands near both.
    const s = [0, 400, 200].map((m) => stop('Grand', 40.5, far(m)))
    expect(buildTransit([a, ...s, route({ route: 'subway', ref: 'A', colour: 'red' }, [a], s)], city).stations).toHaveLength(1)
    // The MTA's Clifton, and OpenStreetMap's on the same platform. Two of the MTA's own stay two.
    const official = parseMTA(['1', '2'].map((complex_id, i) => ({ stop_name: 'Clifton', daytime_routes: 'SIR', complex_id, gtfs_latitude: '40.5', gtfs_longitude: String(far(i * 140)) })))
    const c = stop('Clifton', 40.5, far(-1))
    const { stations } = buildTransit([a, c, route({ route: 'subway', network: 'Staten Island Railway', ref: 'SIR', colour: '#0039a6' }, [a], [c])], city, official)
    expect(stations.map((x) => x.lines.length)).toEqual([1, 1])
  })
  it('a stop past the edge counts only where a line still reaches it', () => {
    const a = track(40.5, -73.05, -72.99), s = [stop('Edge', 40.5, -72.992), stop('Beyond', 40.52, -72.99), stop('In', 40.7, -73.2)]
    expect(buildTransit([a, ...s, route({ route: 'subway', ref: 'A', colour: 'red' }, [a], s)], city).stations.map((x) => x.name)).toEqual(['Edge', 'In'])
  })
  it('platforms of a station are the station, by its English name where one of them has it', () => {
    const a = track(40.5), s = [stop('Lewisham Platform 5', 40.5, -73.55), stop('Lewisham Station, Platform 6', 40.5003, -73.55), stop('경복궁', 40.55, -73.55), stop('경복궁', 40.5502, -73.55)]
    s[3].tags!['name:en'] = 'Gyeongbokgung'
    const c = buildTransit([a, ...s, route({ route: 'subway', ref: 'A', colour: 'red' }, [a], s)], city)
    expect(c.stations.map((x) => x.name).sort()).toEqual(['Gyeongbokgung', 'Lewisham'])
    // Some cities name each platform by its station and a bare number; elsewhere the number is the name's own.
    const names = (id: string, ...n: string[]) => { const at = n.map((x, i) => stop(x, 40.5 + i / 50000, -73.55)); return buildTransit([a, ...at, route({ route: 'tram', ref: '1' }, [a], at)], { ...city, id }).stations.map((x) => x.name) }
    expect(names('warsaw', 'Banacha 03', 'Banacha 04')).toEqual(['Banacha'])
    expect(names('melbourne', 'Richmond 9', 'Richmond 10')).toEqual(['Richmond'])
    expect(names('madrid', 'Atocha - Vía 7', 'Atocha (Vía 1)')).toEqual(['Atocha'])
    expect(names('delhi', 'Sector 28')).toEqual(['Sector 28'])
    expect(names('sydney', 'Terminal 1')).toEqual(['Terminal 1'])
  })
  it('the MTA\'s daytime list stands over the routes\' night stops', () => {
    const a = track(40.5), s = stop('23rd Street', 40.5, -73.55)
    const official = parseMTA([{ stop_name: '23 St', daytime_routes: '6', complex_id: '1', gtfs_latitude: '40.5', gtfs_longitude: '-73.55' }, { stop_name: 'Nowhere' }])
    const c = buildTransit([a, s, route({ route: 'subway', network: 'NYC Subway', ref: '4', colour: 'green' }, [a], [s])], city, official)
    expect(c.stations).toMatchObject([{ name: '23 St', lines: [['6', '#009952']] }])
  })
})

it('reads colours as mappers write them', () => {
  expect(['#ABC', '#0062CF', 'Red', '', 'rainbow', undefined].map(colourOf)).toEqual(['#aabbcc', '#0062cf', '#e0342c', null, null, null])
})
it('simplifies to within the tolerance, keeping the ends', () => {
  expect(simplify([[0, 0], [5, 1], [10, 0], [10, 50]], 4)).toEqual([[0, 0], [10, 0], [10, 50]])
})
