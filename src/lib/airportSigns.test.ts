import { describe, expect, it } from 'vitest'
import { airportRows, type AirportData } from './airportDirectory'
import { AirportFloors, floorName, mayBeOn } from './airportFloors'
import { signedFloor, withSigns } from './airportSigns'
import type { IndoorFloor, IndoorStructure } from './mapboxIndoor'

const floor = (id: string, name: string, zIndex: number, structure = 's'): IndoorFloor => ({ id, name, description: '', structureIds: [structure], zIndex, isDefault: zIndex === 1, connectedFloorIds: [], conflictedFloorIds: [] })
const building = (name: string): IndoorStructure => ({ id: 's', name, latitude: 40.77, longitude: -73.87 })
const loaded = (name: string, floors: IndoorFloor[]) => { const m = new AirportFloors(); m.move({ latitude: 40.77, longitude: -73.87 }); return { m, view: m.load(floors, [building(name)]) } }

describe('floors as the terminal\'s signs name them', () => {
  it('LaGuardia Terminal B\'s gates are on AL and Newark Terminal C\'s on L2', () => {
    expect(loaded('LGA Terminal B', [floor('a', '1', 1), floor('b', '2', 2), floor('c', '3', 3)]).view.floors.map(floorName)).toEqual(['1', 'AL', '3'])
    expect(loaded('EWR Terminal C', [floor('a', '2', 2), floor('b', 'M', 3), floor('c', '3', 4)]).view.floors.map(floorName)).toEqual(['2', 'L2', '3'])
  })
  it('everywhere else keeps the tiles\' names', () => {
    expect(loaded('JFK Terminal 4', [floor('a', '2', 2), floor('b', '3', 3)]).view.floors.map(floorName)).toEqual(['2', '3'])
    expect([signedFloor('LGA Terminal C', '2'), signedFloor('EWR Terminal B', 'M'), signedFloor(undefined, '2'), signedFloor('LGA Terminal B', 'constructor')]).toEqual([undefined, undefined, undefined, undefined])
  })
  it('names the floor once its building has loaded', () => {
    const m = new AirportFloors(), floors = [floor('b', '2', 2)]
    m.move({ latitude: 40.77, longitude: -73.87 })
    m.load(floors, [building('')])
    expect(m.load(floors, [building('LGA Terminal B')]).floors.map(floorName)).toEqual(['AL'])
  })
  it('a directory row on floor 2 reads "Level AL" and still finds its floor', () => {
    const data = { airport: 'LGA', osmBase: '', outlines: [], places: [{ id: 'g', name: '40', category: 'gates', latitude: 40.77, longitude: -73.87, terminal: 'Terminal B', floors: [2] }] } as unknown as AirportData
    const [row] = airportRows(data, [])
    expect(row.floorLabel).toBe('Level AL')
    const { m } = loaded('LGA Terminal B', [floor('a', '1', 1), floor('b', '2', 2)])
    expect(m.focus({ latitude: row.latitude, longitude: row.longitude, floors: row.floors, signs: row.signs, belongs: () => true }).shown?.id).toBe('b')
    expect([mayBeOn(row, 'b', m.allFloors), mayBeOn(row, 'a', m.allFloors)]).toEqual([true, false])
  })
  it('keeps what level:ref says', () => {
    expect(withSigns('LGA Terminal B', [2, 3.5], { 2: 'Arrivals', 3.5: '3A' })).toEqual({ 2: 'Arrivals', 3.5: '3A' })
    expect(withSigns('LGA Terminal B', [2, 3.5], { 3.5: '3A' })).toEqual({ 2: 'AL', 3.5: '3A' })
    expect(withSigns('EWR Terminal C', [2.5], { 2.5: 'M' })).toEqual({ 2.5: 'L2' })
    expect(withSigns('JFK Terminal 4', [3], undefined)).toBeUndefined()
  })
})
