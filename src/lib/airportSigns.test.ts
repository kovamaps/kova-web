import { describe, expect, it } from 'vitest'
import { airportRows, type AirportData } from './airportDirectory'
import { AirportFloors, floorName, mayBeOn } from './airportFloors'
import { floorLabels, levelText, signedFloor, withSigns } from './airportSigns'
import type { IndoorFloor, IndoorStructure } from './mapboxIndoor'

const floor = (id: string, name: string, zIndex: number, structure = 's'): IndoorFloor => ({ id, name, description: '', structureIds: [structure], zIndex, isDefault: zIndex === 1, connectedFloorIds: [], conflictedFloorIds: [] })
const building = (name: string): IndoorStructure => ({ id: 's', name, latitude: 40.77, longitude: -73.87 })
const loaded = (name: string, floors: IndoorFloor[]) => { const m = new AirportFloors(); m.move({ latitude: 40.77, longitude: -73.87 }); return { m, view: m.load(floors, [building(name)]) } }

describe('floors as the terminal\'s signs name them', () => {
  it('LaGuardia Terminal B\'s gates are on AL and Newark\'s on its mezzanine, M', () => {
    expect(loaded('LGA Terminal B', [floor('a', '1', 1), floor('b', '2', 2), floor('c', '3', 3)]).view.floors.map(floorName)).toEqual(['1', 'AL', '3'])
    expect(loaded('EWR Terminal C', [floor('a', '2', 2), floor('b', 'M', 3), floor('c', '3', 4)]).view.floors.map(floorName)).toEqual(['L2', 'M', 'L3'])
  })
  it('everywhere else keeps the tiles\' names', () => {
    expect(loaded('JFK Terminal 4', [floor('a', '2', 2), floor('b', '3', 3)]).view.floors.map(floorName)).toEqual(['2', '3'])
    expect([signedFloor('LGA Terminal C', '2'), signedFloor('JFK Terminal 4', 'M'), signedFloor(undefined, '2'), signedFloor('LGA Terminal B', 'constructor')]).toEqual([undefined, undefined, undefined, undefined])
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
    expect(withSigns('EWR Terminal C', [2.5], { 2.5: 'M' })).toEqual({ 2.5: 'M' })
    expect(withSigns('XXX Terminal', [2.5], { 2.5: 'M' })).toEqual({ 2.5: '2M' })
    expect(withSigns('EWR Terminal A', [2], undefined)).toEqual({ 2: 'L2' })
    expect(withSigns('JFK Terminal 4', [3], undefined)).toBeUndefined()
  })
  it('names a whole building one way, everywhere', () => {
    const of = (b: string, ...n: string[]) => [...floorLabels(b, n).values()]
    expect(of('EWR Terminal C', '1', '2', 'M', '3', '4')).toEqual(['L1', 'L2', 'M', 'L3', 'L4'])
    expect(of('EWR Terminal B', '1', '2', 'M', '3', '4')).toEqual(['L1', 'L2', 'M', 'L3', 'L4'])
    expect(of('EWR Terminal A', '1', '2', '3')).toEqual(['L1', 'L2', 'L3'])
    expect(of('ATL Concourse E', '-2', '1', '2', '3')).toEqual(['B2', '1', '2', '3'])
    expect(of('BOS Terminal A', 'L-1', 'L1', 'L2')).toEqual(['B1', 'L1', 'L2'])
    expect(of('XXX Terminal', '1', 'L2', 'M', '3')).toEqual(['L1', 'L2', 'L2M', 'L3'])
    // Heathrow and Paris have a floor 0 and sign what is under it "-1"; a clash keeps the tiles' names.
    expect(of('LHR Terminal 5', '-1', '0', '1')).toEqual(['-1', '0', '1'])
    expect(of('XXX Terminal', '-1', 'B1', '1')).toEqual(['-1', 'B1', '1'])
    expect(of('MSP Terminal 1', 'M', 'T', '1')).toEqual(['M', 'T', '1'])
    expect([levelText('L2M'), levelText('AL'), levelText('B1'), levelText('M')]).toEqual(['Level 2M', 'Level AL', 'Level B1', 'Mezzanine'])
  })
})
