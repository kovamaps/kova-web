import { describe, expect, it } from 'vitest'
import { BANNED, CITY_LISTS, dayRead, facingTraffic, mergeCameras, osmMapCameras, parseCalgary, parseCanberra, parseChicago, parseDC, parseEdmonton, parseNYC, parseToronto, streetKey, streetSlip, ticketBlock, ticketCorner, withoutBanned, type CameraLists, type Countries, type NYCPlace } from './cameraBuild'
import type { MapCamera } from './cameraTiles'

const node = (id: number, lat: number, lon: number, tags: Record<string, string> = {}) => ({ type: 'node' as const, id, lat, lon, tags })
const cam = (lat: number, lon: number, over: Partial<MapCamera> = {}): MapCamera => ({ id: '', lat, lon, kind: 'fixedRadar', headings: [], source: 'OpenStreetMap', ...over })
const square = (west: number, south: number, size: number) => ({ type: 'Polygon' as const, coordinates: [[[west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south]]] })

describe('building the camera files', () => {
  it('dates a city\'s list by the record in git, the oldest of its files, and only for the very file recorded', () => {
    const on = (read: string, sha256 = 'a') => ({ url: '', read, sha256 })
    const lists: CameraLists = { 'chicago-speed.json': on('2026-12-24'), 'chicago-red.json': on('2026-12-21', 'b'), 'dc.json': on('24 December'), 'calgary.json': on('2026-02-30') }
    expect(dayRead(lists, ['chicago-speed.json'])).toBe('2026-12-24')
    expect(dayRead(lists, CITY_LISTS['City of Chicago'], (f) => (f === 'chicago-red.json' ? 'b' : 'a'))).toBe('2026-12-21')
    // No day, or none that is one, is never guessed at; nor does another answer take this one's day.
    for (const file of ['toronto.json', 'dc.json', 'calgary.json']) expect(() => dayRead(lists, ['chicago-red.json', file]), file).toThrow(`no day for ${file}`)
    expect(() => dayRead(lists, ['chicago-red.json'], () => 'a')).toThrow('chicago-red.json is not the one')
  })
  it('reads limits in their own unit, and drops slips of the keyboard', () => {
    const got = osmMapCameras([node(1, 40, -74, { highway: 'speed_camera', maxspeed: '25 mph' }), node(2, 48, 2, { highway: 'speed_camera', maxspeed: '50' }), node(3, 41, -74, { highway: 'speed_camera', maxspeed: '999' })])
    expect(got.map((c) => [c.maxSpeedKph, !!c.mph])).toEqual([[40, true], [50, false], [undefined, false]])
  })
  it('keeps other enforcement by its rule, and no tolls', () => {
    const got = osmMapCameras([node(1, 40, -74, { highway: 'speed_camera', enforcement: 'bus_lane' }), node(2, 40, -75, { highway: 'toll_gantry' })])
    expect(got.map((c) => [c.kind, c.name])).toEqual([['enforcement', 'Bus lane']])
  })
  it('a city\'s own record replaces OpenStreetMap\'s copy beside it', () => {
    const city = cam(41.8, -87.6, { source: 'City of Chicago' })
    expect(mergeCameras([city], [cam(41.8003, -87.6), cam(41.81, -87.6)]).map((c) => c.source)).toEqual(['City of Chicago', 'OpenStreetMap'])
  })
  it('a city\'s red-light camera replaces OpenStreetMap\'s speed camera within 60 m, and nothing else of another kind', () => {
    const m = (metres: number) => 51 + metres / 111_195
    const merged = (kind: MapCamera['kind'], osm: MapCamera['kind'], metres: number, settled = false) =>
      mergeCameras([cam(51, -114, { kind, source: 'City of Calgary' })], [cam(m(metres), -114, { kind: osm, maxSpeedKph: 50 })], [], settled).map((c) => c.kind)
    // Fetched again, or OpenStreetMap's kept from the published files: the same.
    for (const settled of [false, true]) {
      expect(merged('redLight', 'fixedRadar', 58, settled)).toEqual(['redLight'])
      expect(merged('redLight', 'fixedRadar', 62, settled)).toEqual(['redLight', 'fixedRadar'])
      expect(merged('fixedRadar', 'redLight', 5, settled)).toEqual(['fixedRadar', 'redLight'])
      expect(merged('redLight', 'enforcement', 5, settled)).toEqual(['redLight', 'enforcement'])
    }
    // Two of OpenStreetMap's own, and New York's corners, are still told apart by kind.
    expect(mergeCameras([], [cam(51, -114, { kind: 'redLight' }), cam(51, -114)])).toHaveLength(2)
    expect(mergeCameras([], [cam(40.7, -73.9)], [cam(40.7, -73.9, { kind: 'redLight', source: 'NYC Open Data' })])).toHaveLength(2)
  })
  it('a camera mapped at its pole wins over a corner from the tickets', () => {
    const corner = (lat: number) => cam(lat, -73.9, { source: 'NYC Open Data' })
    expect(mergeCameras([], [cam(40.7006, -73.9)], [corner(40.7), corner(40.71)]).map((c) => [c.source, c.lat])).toEqual([['OpenStreetMap', 40.7006], ['NYC Open Data', 40.71]])
  })
  it('a camera checking eastbound traffic faces west', () => {
    expect([facingTraffic('EB'), facingTraffic('NB'), facingTraffic(undefined)]).toEqual([[270], [180], []])
    expect(['SEB', 'NWB', 'Northbound', 'Eastbound', 'W', 'Sideways'].map((x) => facingTraffic(x)[0])).toEqual([315, 135, 180, 270, 90, undefined])
  })
  it('reads the cities\' files', () => {
    expect(parseChicago([{ latitude: '41.9', longitude: '-87.7', address: '4909 N Cicero Ave', first_approach: 'NB' }, { address: 'nowhere' }], 'fixedRadar')).toMatchObject([{ lat: 41.9, name: '4909 N Cicero Ave', headings: [180] }])
    expect(parseDC({ features: [{ properties: { CAMERA_LATITUDE: 38.9, CAMERA_LONGITUDE: -77, ENFORCEMENT_TYPE: 'Speed', ACTIVE_STATUS: 'Inactive' } }] })).toEqual([])
    expect(parseDC({ features: [{ properties: { CAMERA_LATITUDE: 38.8, CAMERA_LONGITUDE: -77, ENFORCEMENT_TYPE: 'Speed', ACTIVE_STATUS: 'Active', SPEED_LIMIT: 30, LOCATION_DESCRIPTION: '400 BLK SOUTHERN AVE SE SW/B' } }] })).toMatchObject([{ name: '400 Blk Southern Ave SE', headings: [45], maxSpeedKph: 48, mph: true }])
  })
  it('reads Edmonton\'s and Calgary\'s as watching the lights only, as Alberta has them do', () => {
    const [e] = parseEdmonton([{ latitude: '53.45', longitude: '-113.42', approach: '50 Street', cross_street: 'at 23 Avenue', travel_direction: 'Northbound', posted_speed: '60 km/h' }])
    expect(e).toMatchObject({ kind: 'redLight', name: '50 Street at 23 Avenue', headings: [180] })
    expect(e.maxSpeedKph).toBeUndefined()
    const calgary = (description: string) => parseCalgary([{ description, point: { type: 'Point', coordinates: [-114.06, 51.04] } }]).map((c) => [c.name, c.headings[0], c.kind])[0]
    expect(calgary('Macleod Trail and 12 Avenue S.E.\nDirection: Northbound')).toEqual(['Macleod Trail and 12 Avenue S.E.', 180, 'redLight'])
    expect(calgary('9 Avenue and 11 Street S.W.Direction: Eastbound')).toEqual(['9 Avenue and 11 Street S.W.', 270, 'redLight'])
    expect(calgary('11 Avenue & 4 Street SW Westbound')).toEqual(['11 Avenue & 4 Street SW', 90, 'redLight'])
    expect(calgary('52 ST & Peigan TR SE SB')).toEqual(['52 ST & Peigan TR SE', 0, 'redLight'])
    expect(parseCalgary([{ description: 'Nowhere' }, {}])).toEqual([])
  })
  it('reads Toronto\'s and Canberra\'s', () => {
    const at = { type: 'MultiPoint', coordinates: [[-79.51, 43.74]] }
    expect(parseToronto({ features: [{ properties: { NAME: 'Jane St And Clair Rd / Spenvalley Dr' }, geometry: at }, { properties: { NAME: 'Nowhere' }, geometry: null }] })).toMatchObject([{ lat: 43.74, lon: -79.51, kind: 'redLight', name: 'Jane St & Clair Rd / Spenvalley Dr', headings: [], source: 'City of Toronto' }])
    const act = (camera_type: string, location_description: string, more = {}) => ({ camera_type, location_description, latitude: '-35.3', longitude: '149.1', ...more })
    expect(parseCanberra([
      act('RED LIGHT AND SPEED CAMERA', 'NORTHBOURNE AVENUE/LONDON CIRCUIT'), act('FIXED ONLY SPEED CAMERA', 'TUGGERANONG PARKWAY NEAR COTTER ROAD OVERPASS, NORTHBOUND'),
      act('POINT TO POINT CAMERA', 'HINDMARSH DRIVE WESTBOUND BETWEEN MUGGA LANE AND TYAGARAH STREET'),
      // Taken down, a place for a van, and an empty row.
      act('POINT TO POINT CAMERA', 'ATHLLON DRIVE', { decommissioned_camera_date: '2016-11-01T00:00:00.000' }), act('MOBILE SPEED CAMERA', 'SOMEWHERE'), {},
    ]).map((c) => [c.kind, c.name, c.headings])).toEqual([
      ['redLight', 'Northbourne Avenue / London Circuit', []], ['fixedRadar', 'Tuggeranong Parkway near Cotter Road Overpass, northbound', [180]],
      ['averageSpeed', 'Hindmarsh Drive westbound between Mugga Lane and Tyagarah Street', [90]],
    ])
  })
  it('a site listed once per approach is one pin that faces them all', () => {
    const row = (first_approach: string, second_approach?: string) => ({ latitude: '41.9', longitude: '-87.7', intersection: 'Main & 1st', first_approach, second_approach })
    const list = parseChicago([row('NB'), row('WB')], 'redLight')
    expect(mergeCameras(list, []).map((c) => c.headings)).toEqual([[90, 180]])
    // The same twice over, and the answer the same: nothing it was given has changed.
    expect(mergeCameras(list, []).map((c) => c.headings)).toEqual([[90, 180]])
    expect(parseChicago([row('WB', 'EB')], 'fixedRadar')[0].headings).toEqual([90, 270])
  })
  it('places New York\'s cameras at the corner its tickets name', () => {
    const street = (full_street_name: string, coordinates: [number, number][], posted_speed = '') => ({ full_street_name, boroughcode: '2', posted_speed, the_geom: { coordinates: [coordinates] } })
    const streets = [street('E  149 ST', [[-73.92, 40.816], [-73.915, 40.816], [-73.91, 40.816]], '25'), street('MORRIS AVE', [[-73.915, 40.81], [-73.915, 40.816], [-73.915, 40.82]])]
    const ticket = (street_name: string, n = '900', last = '2026-11-30') => ({ street_name, intersecting_street: '', violation_county: 'BX', n, last })
    const { cameras, unplaced } = parseNYC([ticket('EB E 149TH ST @ MORRIS AVE'), ticket('EB E 149TH ST @ MORRIS AVE', '3'), ticket('EB E 149TH ST @ MORRIS AVE', '900', '2026-07-01'), ticket('EB MOON ST @ MARS AVE')], streets, 'fixedRadar')
    expect(cameras).toHaveLength(1)
    expect(cameras[0]).toMatchObject({ kind: 'fixedRadar', headings: [270], maxSpeedKph: 40, mph: true, source: 'NYC Open Data' })
    expect([cameras[0].lon, cameras[0].lat]).toEqual([expect.closeTo(-73.915, 2), 40.816])
    expect(unplaced).toHaveLength(1)
  })
  it('reads the tickets\' spellings and cut-off lines', () => {
    expect(streetKey('E 149TH ST')).toBe(streetKey('E  149 ST'))
    expect(streetKey('GRAND CONCOURSE')).toBe(streetKey('Grand Conc'))
    expect(ticketCorner('NB OCEAN PKWY @ AVEN', 'UE J')?.ways).toContainEqual(['OCEAN PKWY', 'AVENUE J'])
    expect(ticketCorner('no corner')).toBeNull()
    expect(ticketCorner('NWB REMSEN AVE @ LIN', 'DEN BLVD')).toMatchObject({ bound: 'W', ways: expect.arrayContaining([['REMSEN AVE', 'LINDEN BLVD']]) })
    expect(ticketBlock('EB 115 AV. 125 ST -', '135 ST')).toEqual({ on: '115 AV', from: '125 ST', to: '135 ST', bound: 'E' })
    expect(ticketBlock('EB E 149TH ST @ MORR', 'IS AVE')).toBeNull()
  })
  it('knows a slip from another street', () => {
    const slip = (a: string, b: string, cut = false) => streetSlip(streetKey(a), streetKey(b), cut)
    expect([slip('23RD ST', 'W 23 ST'), slip('W 97TH', 'W 97 ST'), slip('HOYT AVE', 'HOYT AVE N'), slip('MANHATTAN COLLE', 'MANHATTAN COLLEGE PKWY', true)]).toEqual([1, 1, 1, 1])
    expect([slip('LAFAYETTE ST', 'LAFAYETTE AVE'), slip('CARROL ST', 'CARROLL ST'), slip('COMMONWEATLH BLVD', 'COMMONWEALTH BLVD')]).toEqual([2, 2, 2])
    expect([slip('42ND ST', '43 ST'), slip('W 23 ST', 'E 23 ST'), slip('142 ST', '42 ST'), slip('MANHATTAN COLLE', 'MANHATTAN COLLEGE PKWY'), slip('OAK ST', 'ELM ST')]).toEqual([null, null, null, null, null])
  })
  it('places a misspelt corner only where one reading of it meets', () => {
    const street = (full_street_name: string, coordinates: [number, number][]) => ({ full_street_name, boroughcode: '3', posted_speed: '25', the_geom: { coordinates: [coordinates] } })
    const ticket = (street_name: string) => ({ street_name, violation_county: 'BK', n: '40', last: '2026-12-01' })
    const place = (streets: ReturnType<typeof street>[], name: string) => parseNYC([ticket(name)], streets, 'fixedRadar')
    const carroll = street('CARROLL ST', [[-73.95, 40.66], [-73.94, 40.66], [-73.93, 40.66]])
    const got = place([carroll, street('NEW YORK AVE', [[-73.94, 40.65], [-73.94, 40.66]])], 'EB CARROL ST @ NEW YORK AVE')
    expect(got.cameras).toMatchObject([{ lat: 40.66, lon: -73.94 }])
    expect(got.read).toHaveLength(1)
    // Carrol for Carroll is a guess, and says so, until a ticket names the corner as it is.
    expect(got.cameras[0].approx).toBe(true)
    const roads = [carroll, street('NEW YORK AVE', [[-73.94, 40.65], [-73.94, 40.66]])]
    expect(parseNYC([ticket('EB CARROL ST @ NEW YORK AVE'), ticket('EB CARROLL ST @ NEW YORK AVE')], roads, 'fixedRadar').cameras).toMatchObject([{ lat: 40.66 }])
    expect(parseNYC([ticket('EB CARROL ST @ NEW YORK AVE'), ticket('EB CARROLL ST @ NEW YORK AVE')], roads, 'fixedRadar').cameras[0].approx).toBeUndefined()
    // A loop meets the street twice, 850 m apart: which end isn't in the ticket.
    expect(place([carroll, street('CARVER LOOP', [[-73.95, 40.66], [-73.95, 40.65], [-73.94, 40.65], [-73.94, 40.66]])], 'EB CARROLL ST @ CARVER LOOP')).toMatchObject({ cameras: [], unplaced: [expect.stringContaining('meets twice')] })
    // Streets that stop 140 m apart have no corner.
    expect(place([carroll, street('NEW YORK AVE', [[-73.94, 40.65], [-73.94, 40.65874]])], 'EB CARROLL ST @ NEW YORK AVE').cameras).toEqual([])
    // East and West 5th both cross it, a mile apart: which one was meant isn't known.
    expect(place([carroll, street('E 5 ST', [[-73.95, 40.65], [-73.95, 40.66]]), street('W 5 ST', [[-73.93, 40.65], [-73.93, 40.66]])], 'EB CARROL ST @ 5TH ST')).toMatchObject({ cameras: [], unplaced: [expect.any(String)] })
    // East New York Avenue is a street of its own, even if only New York Avenue is met here.
    expect(place([carroll, street('NEW YORK AVE', [[-73.94, 40.65], [-73.94, 40.66]]), street('E NEW YORK AVE', [[-73.9, 40.7], [-73.89, 40.7]])], 'EB CARROLL ST @ E NEW YORK AVE').cameras).toEqual([])
    const block = place([carroll, street('1 AVE', [[-73.95, 40.65], [-73.95, 40.66]]), street('2 AVE', [[-73.94, 40.65], [-73.94, 40.66]])], 'EB CARROLL ST. 1 AVE - 2 AVE')
    expect(block.cameras).toMatchObject([{ name: 'Carroll St from 1 Ave to 2 Ave', headings: [270] }])
  })
  it('places New York\'s corners the same whatever order the city sends its rows in', () => {
    const street = (full_street_name: string, posted_speed: string, coordinates: [number, number][]) => ({ full_street_name, boroughcode: '4', posted_speed, the_geom: { coordinates: [coordinates] } })
    const road = (lat: number, mph: string) => street('GRAND CENTRAL PKWY', mph, [[-73.81, lat], [-73.8, lat], [-73.79, lat]])
    const cross = street('168 ST', '25', [[-73.8, 40.71], [-73.8, 40.7171], [-73.8, 40.7173], [-73.8, 40.72]])
    const tickets = [{ street_name: 'EB GRAND CENTRAL PKW', intersecting_street: 'Y @ 168TH ST', violation_county: 'QN', n: '40', last: '2026-12-01' }]
    const both = (a: string, b: string) => { const s = [road(40.7171, a), road(40.7173, b), cross]; return [s, [...s].reverse()].map((x) => parseNYC(tickets, x, 'fixedRadar').cameras) }
    const [one, other] = both('50', '30')
    expect(one).toEqual(other)
    // 50 on the parkway, 30 beside it: which one the camera watches isn't in the ticket.
    expect(one[0].maxSpeedKph).toBeUndefined()
    expect(both('30', '30')[1][0].maxSpeedKph).toBe(48)
  })
  it('tells two meeting places apart by the ticket\'s way, or stands halfway when they are a block apart', () => {
    const street = (full_street_name: string, coordinates: [number, number][], trafdir = 'TW') => ({ full_street_name, boroughcode: '4', posted_speed: '30', trafdir, the_geom: { coordinates: [coordinates] } })
    const ticket = (street_name: string) => ({ street_name, violation_county: 'QN', n: '40', last: '2026-12-01' })
    const place = (streets: ReturnType<typeof street>[], name: string, places: NYCPlace[] = []) => parseNYC([ticket(name)], streets, 'fixedRadar', places)
    // The parkway's halves are 220 m apart; westbound traffic is on the northern one, drawn eastward here.
    const halves = [street('SHORE PKWY', [[-73.81, 40.702], [-73.8, 40.702], [-73.79, 40.702]], 'TF'), street('SHORE PKWY', [[-73.81, 40.7], [-73.8, 40.7], [-73.79, 40.7]], 'FT'), street('ELM ST', [[-73.8, 40.69], [-73.8, 40.7], [-73.8, 40.702], [-73.8, 40.71]])]
    expect(place(halves, 'WB SHORE PKWY @ ELM ST').cameras).toMatchObject([{ lat: 40.702, approx: true }])
    expect(place(halves, 'EB SHORE PKWY @ ELM ST').cameras).toMatchObject([{ lat: 40.7, approx: true }])
    expect(place(halves, 'EB SHORE PKWY @ ELM ST').read[0]).toContain('told by its way')
    // A loop off one street, its ends 170 m apart: between them.
    const loop = [street('HILL RD', [[-73.81, 40.7], [-73.8, 40.7], [-73.798, 40.7], [-73.79, 40.7]]), street('OAK LOOP', [[-73.8, 40.7], [-73.8, 40.705], [-73.798, 40.705], [-73.798, 40.7]])]
    expect(place(loop, 'EB HILL RD @ OAK LOOP').cameras).toMatchObject([{ lat: 40.7, lon: expect.closeTo(-73.799, 4), approx: true }])
    expect(place(loop, 'EB HILL RD @ OAK LOOP').read[0]).toContain('halfway')
    // A place looked up holds only while its street still passes there.
    const gate: NYCPlace = { boro: 'QN', on: 'HILL RD', by: 'COLLEGE ENTR', at: [40.7001, -73.795], why: '' }
    expect(place(loop, 'EB HILL RD @ COLLEGE ENTRANCE').cameras).toEqual([])
    expect(place(loop, 'EB HILL RD @ COLLEGE ENTRANCE', [gate]).cameras).toMatchObject([{ lat: 40.7001, lon: -73.795, approx: true }])
    expect(place(loop, 'EB HILL RD @ COLLEGE ENTRANCE', [{ ...gate, at: [40.71, -73.795] }])).toMatchObject({ cameras: [], unplaced: [expect.stringContaining('no longer there')] })
  })
  it('puts a camera between two corners on the block itself, however few points the city drew it with', () => {
    const street = (full_street_name: string, ...coordinates: [number, number][][]) => ({ full_street_name, boroughcode: '4', posted_speed: '30', trafdir: 'TW', the_geom: { coordinates } })
    const place = (streets: ReturnType<typeof street>[], name: string) => parseNYC([{ street_name: name, violation_county: 'QN', n: '40', last: '2026-12-01' }], streets, 'fixedRadar')
    const cross = [street('1 AVE', [[-73.81, 40.69], [-73.81, 40.7]]), street('2 AVE', [[-73.8, 40.69], [-73.8, 40.7]])]
    // 845 m with a point at either end only: it stood at one of them, 422 m off.
    const oak = street('OAK ST', [[-73.81, 40.7], [-73.8, 40.7]])
    expect(place([oak, ...cross], 'EB OAK ST. 1 AVE - 2 AVE').cameras).toMatchObject([{ lat: expect.closeTo(40.7, 6), lon: expect.closeTo(-73.805, 6), maxSpeedKph: 48 }])
    // Another street the name could be, with a point right by the middle, doesn't draw it over.
    expect(place([oak, ...cross, street('OAK AVE', [[-73.805, 40.6999], [-73.805, 40.68]])], 'EB OAK ST. 1 AVE - 2 AVE').cameras).toMatchObject([{ lat: expect.closeTo(40.7, 6), lon: expect.closeTo(-73.805, 6) }])
    expect(place([street('E 58 ST', [[-73.81, 40.7], [-73.8, 40.7]]), ...cross, street('W 58 ST', [[-73.805, 40.6999], [-73.805, 40.68]])], 'EB 58 ST. 1 AVE - 2 AVE').cameras).toMatchObject([{ lat: expect.closeTo(40.7, 6), lon: expect.closeTo(-73.805, 6) }])
    // Round a bend it is on the bend, not at a corner or across the lots.
    const bend = street('OAK ST', [[-73.81, 40.7], [-73.81, 40.703], [-73.8, 40.703], [-73.8, 40.7]])
    expect(place([bend, ...cross], 'EB OAK ST. 1 AVE - 2 AVE').cameras).toMatchObject([{ lat: expect.closeTo(40.703, 6), lon: expect.closeTo(-73.805, 6) }])
  })
  it('takes a scrap of a name looked up for itself only, not for every street that begins so', () => {
    const street = (full_street_name: string, coordinates: [number, number][]) => ({ full_street_name, boroughcode: '5', posted_speed: '30', trafdir: 'TW', the_geom: { coordinates: [coordinates] } })
    const streets = [street('HILL RD', [[-74.11, 40.6], [-74.1, 40.6], [-74.09, 40.6]]), street('SLOSSON AVE', [[-74.1, 40.59], [-74.1, 40.6]]), street('SLEIGHT AVE', [[-74.09, 40.59], [-74.09, 40.6]])]
    const looked: NYCPlace[] = [{ boro: 'ST', on: 'HILL RD', by: 'SL', as: ['HILL RD', 'SLOSSON AVE'], why: '' }, { boro: 'ST', on: 'HILL RD', by: 'E/B BR', as: ['HILL RD', 'SLOSSON AVE'], why: '' }]
    const lon = (name: string) => parseNYC([{ street_name: name, violation_county: 'ST', n: '40', last: '2026-12-01' }], streets, 'redLight', looked).cameras.map((c) => c.lon)
    expect([lon('EB HILL RD @ SL'), lon('EB HILL RD @ E/B BR')]).toEqual([[-74.1], [-74.1]])
    expect(lon('EB HILL RD @ SLEIGHT AVE')).toEqual([-74.09])
    expect([lon('EB HILL RD @ SLATER BLVD'), lon('EB HILL RD @ E/B BROADWAY')]).toEqual([[], []])
  })
  it('reads a block written without its stop', () => {
    expect(ticketBlock('NB LITTLENECK PWY 61', 'AV - 57 AV')).toEqual({ on: 'LITTLENECK PWY', from: '61 AV', to: '57 AV', bound: 'N' })
    expect(ticketBlock('EB E96TH ST - LEXING', 'TON AVE 1ST AVE')).toEqual({ on: 'E 96TH ST', from: 'LEXINGTON AVE', to: '1ST AVE', bound: 'E' })
  })
  it('leaves out countries that forbid marking them, and 2 km over their border', () => {
    const others = BANNED.filter((c) => c !== 'FR').map((c, i) => ({ properties: { ISO_A2_EH: c }, geometry: square(100 + i, -60, 0.5) }))
    const countries = { features: [{ properties: { ISO_A2: '-99', ISO_A2_EH: 'FR' }, geometry: square(0, 45, 2) }, ...others] } as unknown as Countries
    expect(withoutBanned([cam(46, 1), cam(46, 2.01), cam(46, 2.1)], countries).map((c) => c.lon)).toEqual([2.1])
    // An outline missing from the file must stop the build, not let its cameras in.
    expect(() => withoutBanned([], { features: [] })).toThrow()
  })
})
