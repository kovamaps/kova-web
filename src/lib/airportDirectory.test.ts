import { afterEach, describe, expect, it, vi } from 'vitest'
import { addPlanLabels, airportRows, categoriesIn, directoryGroups, floorsLabel, isFacilityRow, loadAirport, matchesQuery, nameKey, ownerOf, ringsMeet, subtitleOf, terminalDesignation, terminalsIn, type AirportData, type AirportPlace, type DirectoryItem, type PlanLabel } from './airportDirectory'

const m = 1 / 111_320
const at = (x: number, y = 0) => ({ latitude: y * m, longitude: x * m })
const square = (x: number, size: number): [number, number][] => [[x, 0], [x + size, 0], [x + size, size], [x, size], [x, 0]].map(([a, b]) => [a * m, b * m])
const place = (id: string, name: string, category: AirportPlace['category'], x: number, more: Partial<AirportPlace> = {}): AirportPlace => ({ id, name, category, ...at(x, 50), terminal: 'Terminal 4', ...more })
const label = (name: string, category: PlanLabel['category'], x: number, floor?: string): PlanLabel => ({ name, category, ...at(x, 50), floorId: floor && `f${floor}`, floorName: floor })
const data = (...places: AirportPlace[]): AirportData => ({ airport: 'JFK', osmBase: '', license: '', outlines: [{ terminal: 'Terminal 4', ring: square(0, 1000) }], places })

describe('terminals', () => {
  it('owns by the smallest outline, then by the nearest wall', () => {
    const outlines = [{ terminal: 'Big', ring: square(0, 1000) }, { terminal: 'Small', ring: square(100, 100) }]
    expect(ownerOf(at(150, 50), outlines)).toBe('Small')
    expect(ownerOf(at(500, 50), outlines)).toBe('Big')
    expect(ownerOf(at(1100, 50), outlines)).toBe('Big')
    expect(ownerOf(at(1200, 50), outlines)).toBeNull()
  })
  it('tells areas that share ground from ones whose boxes only overlap', () => {
    const ring = (...p: [number, number][]) => p
    const l: [number, number][] = ring([0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10], [0, 0])
    expect(ringsMeet(l, ring([5, 5], [9, 5], [9, 9], [5, 9]))).toBe(false)
    expect(ringsMeet(l, ring([1, 1], [9, 5], [9, 9], [5, 9]))).toBe(true)
    expect(ringsMeet(l, ring([-1, 5], [5, 5], [5, 6], [-1, 6]))).toBe(true) // crossing, no corner inside
    expect(ringsMeet(l, ring([-5, -5], [20, -5], [20, 20], [-5, 20]))).toBe(true)
  })
  it('reads designations and spellings', () => {
    expect(terminalDesignation('JFK Terminal 4')).toBe('4')
    expect(terminalDesignation('Terminal B East Pedestrian Bridge')).toBe('b')
    expect(terminalDesignation('Concourse D')).toBeNull()
    expect(nameKey("Dunkin'")).toBe(nameKey('Dunkin'))
    expect(nameKey('Gate B22')).toBe('b22')
    expect(nameKey('Café')).toBe('cafe')
  })
})

describe('joining the plan\'s labels to the mapped places', () => {
  it('gives a mapped place the floor its label is on, once each', () => {
    const rows = airportRows(data(place('a', 'Hudson', 'shops', 0), place('b', 'Hudson', 'shops', 50)), [label('Hudson', 'shops', 45, '3')])
    expect(rows.map((r) => [r.key, r.floorId, r.floorLabel])).toEqual([['a', undefined, ''], ['b', 'f3', 'Level 3']])
  })
  it('lists labels nobody mapped, in the terminal they stand in', () => {
    expect(airportRows(data(), [label('Checkpoint 2', 'security', 10, '2'), label('12', 'gates', 20)])).toMatchObject([
      { name: 'Checkpoint 2', terminal: 'Terminal 4', floorLabel: 'Level 2' }, { name: 'Gate 12', category: 'gates' }])
  })
  it('matches a gate at its door and stand, and either name of a shared stand', () => {
    const rows = airportRows(data(place('g', 'A1/A2', 'gates', 0)), [label('A2', 'gates', 100, '2'), label('A1', 'gates', 90, '2')])
    expect(rows).toHaveLength(1)
    expect(rows[0].floorId).toBe('f2')
  })
  it('decides between one name on two floors by the row\'s own floor, whichever tile came first', () => {
    const wc = data(place('w', 'Restroom', 'restrooms', 0, { floors: [2] }))
    const upstairs = label('Restroom', 'restrooms', 2, '1'), own = label('Restroom', 'restrooms', 9, '2')
    for (const labels of [[upstairs, own], [own, upstairs]]) expect(airportRows(wc, labels)[0]).toMatchObject({ key: 'w', floorId: 'f2', ...at(9, 50) })
    // Much nearer beats the number: OpenStreetMap can count a terminal's floors from another street.
    expect(airportRows(wc, [upstairs, label('Restroom', 'restrooms', 40, '2')])[0].floorId).toBe('f1')
    // Its floor not loaded yet, it isn't known to be the wrong one: no floor until it is.
    expect(airportRows(wc, [upstairs, { ...own, floorName: undefined }])[0].floorId).toBeUndefined()
  })
  it('gives two doors side by side one row, and a mapped place the nearer of them', () => {
    const doors = [label('Restroom', 'restrooms', 12, '1'), label('Restroom', 'restrooms', 2, '1')]
    for (const labels of [doors, [...doors].reverse()]) {
      expect(airportRows(data(), addPlanLabels([], labels))).toHaveLength(1)
      const rows = airportRows(data(place('w', 'Restroom', 'restrooms', 0)), addPlanLabels([], labels))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject(at(2, 50))
    }
  })
  it('puts a mapped place where the plan draws it', () => {
    expect(airportRows(data(place('a', 'Hudson', 'shops', 0)), [label('Hudson', 'shops', 45, '3')])[0]).toMatchObject({ key: 'a', ...at(45, 50) })
  })
  it('does not take a stop outside for the shop of its name', () => {
    expect(airportRows(data(place('t', 'Terminal 4', 'transit', 0, { terminal: undefined })), [label('Terminal 4', 'shops', 5, '1')])).toHaveLength(2)
  })
  it.each([['Hudson', 'shops'], ['A2', 'gates']] as const)('gives %s one row, with its floor, when the floor loads after the label', (name, category) => {
    const early = { ...label(name, category, 5, '3'), floorName: undefined }
    const first = addPlanLabels([], [early])
    const mapped = data(place('p', name, category, 0))
    expect(airportRows(mapped, first).map((r) => [r.key, r.floorId, r.floorLabel])).toEqual([['p', undefined, '']])
    const second = addPlanLabels(first, [label(name, category, 5, '3')])
    expect(second).toHaveLength(1)
    expect(airportRows(mapped, second)).toMatchObject([{ key: 'p', floorId: 'f3', floorLabel: 'Level 3' }])
    expect(addPlanLabels(second, [early])).toBe(second)
  })
  it('keeps the same list while tiles bring nothing new', () => {
    const known = addPlanLabels([], [label('Hudson', 'shops', 0, '1')])
    expect(addPlanLabels(known, [label('Hudson', 'shops', 4, '1')])).toBe(known)
    expect(addPlanLabels(known, [label('Hudson', 'shops', 90, '1')])).toHaveLength(2)
    expect(addPlanLabels(known, [label('Hudson', 'shops', 0, '2')])).toHaveLength(2)
  })
})

describe('rows', () => {
  const row = (p: AirportPlace) => airportRows(data(p), [])[0]
  it('say what has a business to look up', () => {
    expect(['gates', 'restrooms', 'food', 'lounges'].map((c) => isFacilityRow(row(place('x', 'X', c as AirportPlace['category'], 0))))).toEqual([true, true, false, false])
    expect(isFacilityRow(row(place('x', 'ATM', 'services', 0, { kind: 'atm' })))).toBe(true)
    expect(isFacilityRow({ ...row(place('x', 'X', 'services', 0)), facility: true })).toBe(true)
    expect(['taxi', 'pickup', 'car_rental'].map((kind) => isFacilityRow(row(place('x', 'X', 'ground', 0, { kind }))))).toEqual([true, true, false])
    expect(['transit', 'parking'].map((c) => isFacilityRow(row(place('x', 'X', c as AirportPlace['category'], 0))))).toEqual([true, true])
    const joined = (facility: boolean) => airportRows(data(place('x', 'Desk', 'services', 0)), [{ ...label('Desk', 'services', 0, '1'), facility }])[0]
    expect([true, false].map((f) => isFacilityRow(joined(f)))).toEqual([true, false])
  })
})

describe('search, filters and order', () => {
  const rows = airportRows(data(
    place('1', 'B10', 'gates', 0), place('2', 'B9', 'gates', 0), place('3', 'A1', 'gates', 0, { terminal: 'Terminal 5' }),
    place('4', 'Joe', 'food', 0, { kind: 'cafe', floors: [2, 3] }), place('5', 'Terminal 4 Bus Stop', 'transit', 0, { terminal: undefined, serves: ['Terminal 4'], detail: 'M60 SBS', kind: 'bus_station' })), [])
  const names = (f: Parameters<typeof directoryGroups>[1]) => directoryGroups(rows, f).flatMap((g) => g.items.map((i) => i.name))
  it('puts the terminal on screen first and counts the way people do', () => {
    expect(names({ category: 'gates', current: 'Terminal 4' })).toEqual(['B9', 'B10', 'A1'])
    expect(names({ category: 'gates', current: 'Terminal 5' })).toEqual(['A1', 'B9', 'B10'])
  })
  it('narrows by terminal, with the stops that serve it', () => {
    expect(names({ terminal: 'Terminal 5' })).toEqual(['A1'])
    expect(names({ terminal: 'Terminal 4' })).toContain('Terminal 4 Bus Stop')
    expect(terminalsIn(rows)).toEqual(['Terminal 4', 'Terminal 5'])
    expect(categoriesIn(rows, 'Terminal 5')).toEqual(['gates'])
  })
  it.each([['coffee', ['Joe']], ['coffee t4', ['Joe']], ['coffee terminal 4', ['Joe']], ['coffee t5', []], ['gate b9', ['B9']], ['m60', ['Terminal 4 Bus Stop']], ['  ', ['B9', 'B10', 'A1', 'Joe', 'Terminal 4 Bus Stop']]])('finds %j', (query, want) => {
    expect(names({ query, current: 'Terminal 4' })).toEqual(want)
  })
  it('says the floor and terminal once', () => {
    expect(floorsLabel([-1, 2])).toBe('Level B1, 2')
    expect(floorsLabel(undefined)).toBe('')
    const row = (o: Partial<DirectoryItem>) => ({ key: '', name: 'x', category: 'transit', floorLabel: '', ...at(0), ...o }) as DirectoryItem
    expect(subtitleOf(row({ terminal: 'Terminal 4', detail: 'AirTrain' }), true)).toBe('Terminal 4 · AirTrain')
    expect(subtitleOf(row({ terminal: 'Terminal 4', name: 'Terminal 4 Hall' }), true)).toBe('')
    expect(matchesQuery(row({ name: 'Hudson' }), 'huds')).toBe(true)
  })
})

describe('loading', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
  it('asks once, waits after a failure, then tries again and keeps the answer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('<!doctype html>')).mockImplementation(async () => Response.json(data()))
    vi.stubGlobal('fetch', fetcher)
    expect(await Promise.all([loadAirport('JFK'), loadAirport('JFK')])).toEqual([null, null])
    expect(await loadAirport('JFK')).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 31_000)
    expect(await loadAirport('JFK')).toMatchObject({ airport: 'JFK' })
    await loadAirport('JFK')
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(await loadAirport('MIA')).toBeNull()
  })
  it('refuses another airport\'s file', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data())))
    expect(await loadAirport('LGA')).toBeNull()
  })
})
