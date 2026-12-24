import { describe, expect, it } from 'vitest'
import { AirportFloors } from './airportFloors'
import { KIND_RULES, directoryCategory, floorsOf, floorsShown, indoorKind, indoorName, isDirectoryPlace, isFacility, openingAtGates, parseFloor, parseStructure, structureNear, visibleFloorIds, type IndoorFloor, type IndoorStructure } from './mapboxIndoor'
import { BUNDLED_VENUES, airportFromStructureName, browseName, mergeVenues, parseVenueRows, venueAt } from './venues'

const floor = (id: string, structure: string, z: number, isDefault = false, extra: Partial<IndoorFloor> = {}): IndoorFloor => ({
  id, name: String(z), description: '', structureIds: [structure], zIndex: z, isDefault, connectedFloorIds: [], conflictedFloorIds: [], ...extra,
})

describe('Mapbox indoor floors', () => {
  const floors = [
    floor('t4-1', 'T4', 1, true, { conflictedFloorIds: ['t4-2'] }),
    floor('t4-2', 'T4', 2, false, { conflictedFloorIds: ['t4-1'], connectedFloorIds: ['b-2'] }),
    floor('b-1', 'B', 1, true, { conflictedFloorIds: ['b-2'] }),
    floor('b-2', 'B', 2, false, { conflictedFloorIds: ['b-1'] }),
    floor('t5-1', 'T5', 1, true),
  ]

  it('shows every default floor when nothing is chosen', () => {
    expect(visibleFloorIds(floors, [])).toEqual(['b-1', 't4-1', 't5-1'])
    expect(visibleFloorIds(floors, [['missing']])).toEqual(['b-1', 't4-1', 't5-1'])
  })

  it('a chosen floor brings its connected floors and replaces those buildings only', () => {
    expect(visibleFloorIds(floors, [['t4-2', 'b-2']])).toEqual(['b-2', 't4-2', 't5-1'])
  })

  it('leaves each building on the last pick that reached it, loaded or not', () => {
    expect(visibleFloorIds(floors, [['b-1'], ['t4-2', 'b-2']])).toEqual(['b-1', 't4-2', 't5-1'])
    // Terminal 4's tiles have gone: the floor it brought B to stays.
    expect(visibleFloorIds(floors.slice(2), [['t4-2', 'b-2']])).toEqual(['b-2', 't5-1'])
  })

  it('parses tile properties, splitting id lists on semicolons', () => {
    expect(parseFloor({ id: 'f', name: '3', description: 'Gates Level', structure_ids: 'a;b', z_index: 3, is_default: true, connected_floor_ids: 'x', conflicted_floor_ids: '' })).toEqual({
      id: 'f', name: '3', description: 'Gates Level', structureIds: ['a', 'b'], zIndex: 3, isDefault: true, connectedFloorIds: ['x'], conflictedFloorIds: [],
    })
    expect(parseFloor({ name: 'no id' })).toBeNull()
    expect(parseStructure({ id: 's', center_lat: 40.64, center_lon: -73.78 }, new Map([['s', 'JFK Terminal 4']]))).toEqual({ id: 's', name: 'JFK Terminal 4', latitude: 40.64, longitude: -73.78 })
    expect(parseStructure({ id: 's' })).toBeNull()
  })

  it('picks the nearest building, and a car park only when nothing else is near', () => {
    const t4 = { id: 'T4', name: 'JFK Terminal 4', latitude: 40.6441, longitude: -73.7822 }
    const garage = { id: 'P', name: 'JFK Terminal 4 Parking', latitude: 40.6445, longitude: -73.7830 }
    const here = { latitude: 40.6445, longitude: -73.7831 }
    expect(structureNear(here, [t4, garage])?.id).toBe('T4')
    expect(structureNear(here, [garage])?.id).toBe('P')
    expect(structureNear({ latitude: 41, longitude: -73 }, [t4, garage])).toBeNull()
    expect(floorsOf(t4, floors).map((f) => f.id)).toEqual(['t4-1', 't4-2'])
  })

  it('sorts labels into the directory groups and drops non-places', () => {
    expect(directoryCategory({ class: 'restaurants' })).toBe('food')
    expect(directoryCategory({ class: 'retail' })).toBe('shops')
    expect(directoryCategory({ class: 'travel', shape_type: 'gate' })).toBe('gates')
    expect(isDirectoryPlace({ name: 'Shake Shack', shape_type: 'occupant', class: 'restaurants' })).toBe(true)
    expect(isDirectoryPlace({ name: 'B32', shape_type: 'gate' })).toBe(true)
    expect(isDirectoryPlace({ name: 'Elevator', shape_type: 'poi', class: 'connector', type: 'elevator' })).toBe(false)
    expect(isDirectoryPlace({ name: '', shape_type: 'room', class: 'retail' })).toBe(false)
    expect(isDirectoryPlace({ name: 'Level 1', shape_type: 'floor' })).toBe(false)
  })
})

describe('the floor a terminal opens on', () => {
  const at = (id: string, description: string, z: number, isDefault = false) => floor(id, id[0], z, isDefault, { description })
  const opens = (floors: IndoorFloor[]) => openingAtGates(floors).filter((f) => f.isDefault).map((f) => f.id)
  // As the iPhone app's testATerminalOpensOnItsGates has them.
  it('is the one with its gates', () => {
    expect(opens([
      at('a1', 'Baggage Claim & Gates Level', 0, true), at('a2', 'Check-In & Gates Level', 1), at('a3', 'Gates Level', 2),
      at('b1', 'Baggage Claim', 0, true), at('b2', '', 1),
      at('c1', 'Gates Level', 0), at('c2', 'Gates Level', 1, true),
    ])).toEqual(['a3', 'b1', 'c2'])
  })
  it('is JFK Terminal 4\'s third, LaGuardia B\'s arrivals level and Newark\'s second', () => {
    expect(opens([at('d1', 'Baggage Claim & Gates Level', 0, true), at('d2', 'Gates Level', 1), at('d3', 'Gates Level', 2), at('d4', 'Check-In & Lounge Level', 3)])).toEqual(['d3'])
    expect(opens([at('e1', 'Ground Floor Entrance', 0, true), at('e2', 'Baggage Claim & Gates Level', 1), at('e3', 'Check-In Level', 2)])).toEqual(['e2'])
    expect(opens([at('f1', 'Baggage Claim', 0, true), at('f2', 'Gates Level', 1), at('f3', 'Check-In Level', 2)])).toEqual(['f2'])
    // Not JFK Terminal 5's way out.
    expect(opens([at('g1', 'Arrival Gates Level', 0), at('g2', 'Departures', 1, true)])).toEqual(['g2'])
  })
  describe('where terminals A and B share their default and only A has a gates floor', () => {
    const shared = at('shared', 'Ground Floor', 0, true), gates = at('gates', 'Gates Level', 1), upper = at('upper', 'Lounges', 2)
    const a = { id: 'A', name: 'Terminal A', latitude: 0, longitude: 0 }, b = { id: 'B', name: 'Terminal B', latitude: 0, longitude: 0.005 }
    // As the tiles have them: every floor of a building conflicts with its others.
    const floors: IndoorFloor[] = [
      { ...shared, structureIds: ['A', 'B'], conflictedFloorIds: ['gates', 'upper'] },
      { ...gates, structureIds: ['A'], conflictedFloorIds: ['shared', 'upper'] },
      { ...upper, structureIds: ['A'], conflictedFloorIds: ['shared', 'gates'] },
    ]
    const start = () => { const m = new AirportFloors(); m.load(floors, [a, b]); return m }
    it('opens A on its gates and keeps B on the shared floor', () => {
      expect(opens(floors)).toEqual(['shared', 'gates'])
      expect(visibleFloorIds(openingAtGates(floors), [])).toEqual(['gates', 'shared'])
      const m = start()
      expect(m.move(a).shown?.id).toBe('gates')
      expect(m.move(b).shown?.id).toBe('shared')
    })
    it('keeps B\'s floor when another is picked in A, and moves both when the shared one is', () => {
      const m = start()
      m.move(a)
      expect(m.pick('upper')).toMatchObject({ shown: { id: 'upper' }, visible: ['shared', 'upper'] })
      expect(m.move(b).shown?.id).toBe('shared')
      m.move(a)
      expect(m.pick('shared')).toMatchObject({ shown: { id: 'shared' }, visible: ['shared'] })
      expect(m.pick('gates')).toMatchObject({ shown: { id: 'gates' }, visible: ['gates', 'shared'] })
    })
    it('drops the shared floor once both have a gates floor', () => {
      expect(opens([...floors, { ...at('bGates', 'Gates Level', 1), structureIds: ['B'] }])).toEqual(['gates', 'bGates'])
    })
  })
  describe('where A shares its ground floor with B and its gates floor with C', () => {
    const terminal = (id: string, longitude: number) => ({ id, name: `Terminal ${id}`, latitude: 0, longitude })
    const [a, b, c] = [terminal('A', 0), terminal('B', 0.005), terminal('C', -0.005)]
    const ground: IndoorFloor = { ...at('ground', 'Ground Floor', 0, true), structureIds: ['A', 'B'], conflictedFloorIds: ['gates'] }
    const gates: IndoorFloor = { ...at('gates', 'Gates Level', 1), structureIds: ['A', 'C'], conflictedFloorIds: ['ground', 'cGround'] }
    const cGround: IndoorFloor = { ...at('cGround', 'Baggage Claim', 0, true), structureIds: ['C'], conflictedFloorIds: ['gates'] }
    const on = (floors: IndoorFloor[]) => { const m = new AirportFloors(); m.load(floors, [a, b, c]); return [a, b, c].map((t) => m.move(t).shown?.id) }
    it('opens A and C on the gates and B on the ground, in whatever order the tiles have them', () => {
      for (const floors of [[ground, gates, cGround], [cGround, gates, ground], [gates, ground, cGround]]) expect(on(floors)).toEqual(['gates', 'ground', 'gates'])
      const shown = floorsShown(openingAtGates([ground, gates, cGround]), [])
      expect(shown.visible).toEqual(['gates', 'ground'])
      expect(shown.parts).toEqual([{ id: 'ground', on: ['B'], off: ['A'] }])
    })
    it('does so when Mapbox opens both floors, or C has gates of its own', () => {
      expect(on([ground, { ...gates, isDefault: true }])).toEqual(['gates', 'ground', 'gates'])
      const cGates: IndoorFloor = { ...at('cGates', 'Gates Level', 2, true), structureIds: ['C'], conflictedFloorIds: ['gates'] }
      expect(on([ground, { ...gates, conflictedFloorIds: ['ground', 'cGates'] }, cGates])).toEqual(['gates', 'ground', 'cGates'])
    })
    it('puts A on the floor picked there, though it connects to one that would come first', () => {
      const m = new AirportFloors()
      m.load([ground, { ...gates, connectedFloorIds: ['ground'] }, cGround], [a, b, c])
      m.move(a)
      expect(m.pick('ground').shown?.id).toBe('ground')
      expect(m.move(c).shown?.id).toBe('gates')
      m.move(a)
      expect(m.pick('gates').shown?.id).toBe('gates')
      expect(m.move(b).shown?.id).toBe('ground')
    })
    it('keeps two parts of one level in a building', () => {
      const wing = { ...at('wing', 'Gates Level', 1, true), structureIds: ['A'] }, other = { ...at('other', 'Offices', 1, true), structureIds: ['A'] }
      expect(floorsShown(openingAtGates([wing, other]), [])).toMatchObject({ visible: ['other', 'wing'], parts: [] })
    })
  })
  it('gives way to a floor picked by hand', () => {
    const terminal = { id: 'd', name: 'JFK Terminal 4', center: { latitude: 40.64, longitude: -73.78 } } as unknown as IndoorStructure
    const own = [at('d1', 'Baggage Claim', 0, true), at('d3', 'Gates Level', 2)].map((f, _, all) => ({ ...f, conflictedFloorIds: all.filter((x) => x !== f).map((x) => x.id) }))
    const model = new AirportFloors()
    model.load(own, [terminal])
    expect(visibleFloorIds(openingAtGates(own), [])).toEqual(['d3'])
    expect(visibleFloorIds(openingAtGates(own), [['d1']])).toEqual(['d1'])
  })
})

describe('venues', () => {
  it('reads the airport code from a Mapbox structure name', () => {
    expect(airportFromStructureName('ATL Concourse D', { latitude: 33.64, longitude: -84.43 })).toMatchObject({ shortName: 'ATL', name: 'ATL Airport', kind: 'airport', radius: 2500 })
    expect(airportFromStructureName('Terminal 4', { latitude: 0, longitude: 0 })).toBeNull()
    expect(airportFromStructureName('Jfk Terminal 4', { latitude: 0, longitude: 0 })).toBeNull()
  })

  it('finds the smallest venue under a point', () => {
    expect(venueAt({ latitude: 40.7518, longitude: -73.9966 }, BUNDLED_VENUES)?.shortName).toBe('Moynihan')
    expect(venueAt({ latitude: 40.644, longitude: -73.783 }, BUNDLED_VENUES)?.shortName).toBe('JFK')
    expect(venueAt({ latitude: 10, longitude: 10 }, BUNDLED_VENUES)).toBeNull()
  })

  it('shortens names the way the iPhone Browse button does', () => {
    expect(browseName('John F. Kennedy International Airport Terminal 4')).toBe('Terminal 4')
    expect(browseName('World Trade Center Transportation Hub - Oculus')).toBe('Oculus')
    expect(browseName('JFK')).toBe('JFK')
  })

  it('merges table rows over the bundle and ignores bad rows', () => {
    const rows = parseVenueRows([
      { short_name: 'JFK', name: 'JFK moved', latitude: 40.65, longitude: -73.78, radius_m: 1800, kind: 'airport' },
      { short_name: 'LAX', name: 'Los Angeles International Airport', latitude: 33.94, longitude: -118.4, radius_m: 2000, kind: 'airport' },
      { short_name: 'bad', name: 'x', latitude: 999, longitude: 0, radius_m: 10, kind: 'mall' },
      { short_name: 'odd', name: 'x', latitude: 1, longitude: 1, radius_m: 100, kind: 'castle' },
    ])
    expect(rows.map((r) => r.shortName)).toEqual(['JFK', 'LAX', 'odd'])
    expect(rows[2].kind).toBe('other')
    const merged = mergeVenues(rows)
    expect(merged.find((x) => x.shortName === 'JFK')?.radius).toBe(1800)
    expect(merged.length).toBe(BUNDLED_VENUES.length + 2)
    expect(parseVenueRows('nope')).toEqual([])
  })
})

describe('unnamed amenities and airport kinds', () => {
  it('names a badge by what it shows', () => {
    expect(indoorName({ type: 'restrooms' })).toBe('Restroom')
    expect(indoorName({ type: 'elevator', name: ' ' })).toBe('Elevator')
    expect(indoorName({ shape_type: 'gate', name: 'B22' })).toBe('Gate B22')
    expect(indoorName({ shape_type: 'gate', name: 'Gate 7' })).toBe('Gate 7')
    expect(indoorName({ class: 'corridor' })).toBeNull()
  })
  it('puts carousels, checkpoints, check-in and airline lounges in groups of their own', () => {
    expect(directoryCategory({ shape_type: 'carousel', class: 'travel' })).toBe('baggage')
    expect(directoryCategory({ class: 'ticketing' })).toBe('checkin')
    expect(directoryCategory({ class: 'security' })).toBe('security')
    expect(directoryCategory({ class: 'services', name: 'Delta Sky Club' })).toBe('lounges')
    expect(directoryCategory({ class: 'venue_services', type: 'restrooms' })).toBe('restrooms')
  })
  // As the tiles have them (JFK, LGA and EWR, December 2026).
  it.each([
    ['checkin', { shape_type: 'occupant', class: 'travel', type: 'ticketing', name: 'Delta Air Lines Check-In' }],
    ['checkin', { shape_type: 'occupant', class: 'travel', type: 'ticketing', name: 'United Airlines Polaris/Premier 1K Check-In' }],
    ['lounge', { shape_type: 'occupant', class: 'travel', type: 'airport_lounges', name: 'Art & Lounge' }],
    ['baggage', { shape_type: 'occupant', class: 'travel', type: 'airline_services', name: 'Iberia Baggage Services' }],
    ['baggage', { shape_type: 'area', class: 'baggage_claim_area', type: 'baggage_claim_area', name: 'Baggage Claim Area' }],
    ['security', { shape_type: 'area', class: 'security', type: 'security', name: 'Security' }],
    ['taxi', { shape_type: 'occupant', class: 'transportation', type: 'taxi_services', name: 'Taxi' }],
    ['bus', { shape_type: 'poi', class: 'shuttle', type: 'shuttle', name: 'Shuttle' }],
    ['rail', { shape_type: 'room', class: 'train_station', type: 'train_station', name: 'AirTrain' }],
    ['lodging', { shape_type: 'occupant', class: 'travel', type: 'lodging', name: 'TWA Hotel' }],
    ['money', { shape_type: 'poi', class: 'venue_services', type: 'atm', name: 'ATM' }],
    ['service', { shape_type: 'occupant', class: 'services', type: 'services', name: 'Smarte Carte' }],
  ])('knows %s from the class, type and name together', (kind, p) => expect(indoorKind(p)).toBe(kind))
  it('lists checkpoints and claim halls, but not the way out or the lifts', () => {
    const security = { shape_type: 'area', class: 'security', type: 'security' }
    expect(isDirectoryPlace({ ...security, name: 'Security' })).toBe(true)
    expect(isDirectoryPlace({ ...security, name: 'SecurityZoneExit' })).toBe(false)
    expect(isDirectoryPlace({ shape_type: 'poi', class: 'connector', type: 'wheelchairlift', name: 'Wheelchairlift' })).toBe(false)
    expect(indoorName({ type: 'wheelchairlift', name: 'Wheelchairlift' })).toBe('Wheelchair Lift')
  })
  it('looks up businesses only', () => {
    const is = (cls: string, type: string, more = {}) => isFacility({ class: cls, type, ...more })
    for (const [c, t] of [['venue_services', 'restrooms'], ['connector', 'elevator'], ['security', 'security'], ['travel', 'baggage_carousels'], ['travel', 'ticketing'], ['venue_services', 'atm'], ['healthcare', 'healthcare']]) expect(is(c, t), t).toBe(true)
    expect(is('travel', 'gates', { shape_type: 'gate' })).toBe(true)
    for (const [c, t] of [['restaurants', 'bar'], ['retail', 'retail'], ['travel', 'airport_lounges'], ['travel', 'lodging'], ['services', 'salons_and_spas']]) expect(is(c, t), t).toBe(false)
  })
  it('has one rule per kind', () => expect(new Set(KIND_RULES.map((r) => r[0])).size).toBe(KIND_RULES.length))
})
