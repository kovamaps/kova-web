import { describe, expect, it } from 'vitest'
import { AirportFloors, floorNumber, markerState, mayBeOn, planShown, swapsFloor } from './airportFloors'
import type { IndoorFloor, IndoorStructure } from './mapboxIndoor'

const m = 1 / 111_320
const at = (x: number) => ({ latitude: 0, longitude: x * m })
const floor = (s: string, n: number, isDefault = false): IndoorFloor => ({ id: `${s}${n}`, name: String(n), description: '', structureIds: [s], zIndex: n, isDefault, connectedFloorIds: [], conflictedFloorIds: [1, 2, 3].filter((x) => x !== n).map((x) => `${s}${x}`) })
const structure = (id: string, x: number): IndoorStructure => ({ id, name: `Terminal ${id}`, ...at(x) }) as IndoorStructure
const floors = [floor('a', 1), floor('a', 2, true), floor('a', 3), floor('b', 1, true), floor('b', 2)]
const both = [structure('a', 0), structure('b', 600)]
const start = (x = 0) => { const f = new AirportFloors(); f.load(floors, both, 0); f.move(at(x), 0); return f }

describe('the plan\'s fade', () => {
  it('shows the floor button once the plan can be seen, and drops it once it can\'t', () => {
    expect(planShown(15.7, false)).toBe(false)
    expect(planShown(15.8, false)).toBe(true)
    expect(planShown(15.7, true)).toBe(true)
    expect(planShown(15.6, true)).toBe(false)
  })
  it('crossfades only when a building swaps its own floor', () => {
    expect(swapsFloor(['a2', 'b1'], ['a3', 'b1'], floors)).toBe(true)
    expect(swapsFloor(['a2'], ['a2', 'b1'], floors)).toBe(false)
    expect(swapsFloor([], ['a2'], floors)).toBe(false)
  })
})

describe('floors', () => {
  it('starts on each building\'s own default and lists its floors', () => {
    const v = start().view
    expect(v.structure?.id).toBe('a')
    expect(v.floors.map((f) => f.id)).toEqual(['a1', 'a2', 'a3'])
    expect(v.shown?.id).toBe('a2')
    expect(v.visible).toEqual(expect.arrayContaining(['a2', 'b1']))
  })
  it('keeps a picked floor when you pan to the next terminal and back', () => {
    const f = start()
    expect(f.pick('a3').shown?.id).toBe('a3')
    expect(f.move(at(600)).shown?.id).toBe('b1')
    expect(f.move(at(0)).shown?.id).toBe('a3')
  })
  it('hands back the same view while nothing changed', () => {
    const f = start()
    expect(f.move(at(5))).toBe(f.view)
    const v = f.view
    expect(f.load([...floors], [...both])).toBe(v)
  })
  it('moves the terminals a floor connects to with it, and keeps them there as you pan', () => {
    const f = new AirportFloors()
    f.load(floors.map((x) => (x.id === 'a3' ? { ...x, connectedFloorIds: ['b2'] } : x)), both, 0); f.move(at(0), 0)
    const { visible } = f.pick('a3')
    expect(visible).toEqual(['a3', 'b2'])
    expect(f.move(at(600)).shown?.id).toBe('b2')
    expect(f.view.visible).toEqual(visible)
    expect(f.pick('b1').visible).toEqual(['a3', 'b1'])
  })
  it('does not take a lettered floor for the number of its place in the order', () => {
    expect(floorNumber({ ...floor('b', 2), name: 'M' })).toBeNull()
    expect(floorNumber({ ...floor('b', 3), name: '3A' })).toBeNull()
    expect(floorNumber({ ...floor('b', 2), name: '' })).toBe(2)
  })
  it('goes by the walls you are in before the nearest centre', () => {
    const f = start()
    f.setOutlines((p) => (p.longitude > 200 * m ? 'b' : null))
    expect(f.move(at(250)).structure?.id).toBe('b')
    expect(f.move(at(150)).structure?.id).toBe('a')
  })
  it('ignores a floor of another building', () => expect(start().pick('b2').shown?.id).toBe('a2'))
})

describe('a row tapped in the directory', () => {
  const inB = (s: IndoorStructure) => s.id === 'b'
  it('switches its building when the camera gets there, by sign number', () => {
    const f = start()
    f.focus({ ...at(500), floors: [2], belongs: inB }, 0)
    expect(f.view.shown?.id).toBe('a2')
    expect(f.move(at(500), 1000).shown?.id).toBe('b2')
  })
  it('waits for a building that has not loaded, but not for ever', () => {
    const f = new AirportFloors()
    f.load(floors.slice(0, 3), [both[0]], 0); f.move(at(500), 0)
    f.focus({ ...at(500), floors: [2], belongs: inB }, 0)
    expect(f.load(floors, both, 5000).shown?.id).toBe('b2')
    const late = new AirportFloors()
    late.load(floors.slice(0, 3), [both[0]], 0); late.move(at(500), 0)
    late.focus({ ...at(500), floors: [2], belongs: inB }, 0)
    late.load(floors, both, 16_000)
    expect(late.move(at(600), 16_001).shown?.id).toBe('b1')
  })
  it('waits for its floor when the building\'s floors load a few at a time', () => {
    const f = new AirportFloors()
    f.load([floor('b', 1, true)], both, 0); f.move(at(600), 0)
    f.focus({ ...at(600), floors: [2], belongs: inB }, 0)
    expect(f.view.shown?.id).toBe('b1')
    expect(f.load(floors, both, 2000).shown?.id).toBe('b2')
    // Settled: a floor picked by hand afterwards stays.
    expect(f.pick('b1', 2500).shown?.id).toBe('b1')
    expect(f.move(at(590), 3000).shown?.id).toBe('b1')
  })
  it('holds the row\'s building while the camera is at it, even with another nearer', () => {
    const f = start(250)
    f.focus({ ...at(250), floorId: 'b2', belongs: inB }, 0)
    expect(f.move(at(250), 100).structure?.id).toBe('b')
    expect(f.move(at(0), 200).structure?.id).toBe('a')
    expect(f.move(at(250), 300).structure?.id).toBe('a')
  })
  it('waits for the building when its floor loads first, then holds it with another nearer', () => {
    const f = new AirportFloors()
    f.load(floors, [both[0]], 0); f.move(at(250), 0)
    f.focus({ ...at(250), floorId: 'b2', belongs: inB }, 0)
    expect(f.view.structure?.id).toBe('a')
    const v = f.load(floors, both, 1000)
    expect([v.structure?.id, v.shown?.id]).toEqual(['b', 'b2'])
  })
  it('is overruled by picking the floor that already shows', () => {
    const f = new AirportFloors()
    f.load([floor('b', 1, true)], both, 0); f.move(at(600), 0)
    f.focus({ ...at(600), floors: [2], belongs: inB }, 0)
    f.pick('b1', 100)
    expect(f.load(floors, both, 200).shown?.id).toBe('b1')
  })
  it('is overruled by a floor picked by hand', () => {
    const f = start()
    f.focus({ ...at(500), floors: [2], belongs: inB }, 0)
    f.pick('a3', 1)
    expect(f.move(at(600), 2).shown?.id).toBe('b1')
  })
  it('leaves the floors alone when it has none, or one Mapbox does not', () => {
    const f = start()
    expect(f.focus({ ...at(0), belongs: () => true }, 0).shown?.id).toBe('a2')
    expect(f.focus({ ...at(0), floors: [9], belongs: () => true }, 0).shown?.id).toBe('a2')
  })
})

describe('a tapped row the plan has a label for', () => {
  const inB = (s: IndoorStructure) => s.id === 'b'
  const row = { ...at(600), labelled: true, belongs: inB }
  const label = (floorId: string, x = 605) => ({ floorId, ...at(x) })
  it('opens the floor the directory already has from the plan', () => {
    const f = start(600)
    expect(f.focus({ ...at(600), floorId: 'b2', floors: [1], belongs: inB }, 0).shown?.id).toBe('b2')
    expect(f.wanted).toBeNull()
  })
  it('finds the floor of a row that has none, once its label loads', () => {
    const f = start()
    f.focus(row, 0)
    expect(f.wanted).not.toBeNull()
    f.move(at(600), 1000)
    expect(f.found(null, 1100).shown?.id).toBe('b1')
    expect(f.found(label('b2'), 1200).shown?.id).toBe('b2')
    expect(f.settled).toEqual({ floorId: 'b2', at: at(605) })
    expect(f.wanted).toBeNull()
  })
  it('shows the number\'s floor meanwhile, then the label\'s', () => {
    const f = start(600)
    expect(f.focus({ ...row, floors: [2] }, 0).shown?.id).toBe('b2')
    expect(f.found(label('b1'), 100).shown?.id).toBe('b1')
  })
  it('stops looking once you pick a floor, give the row up, leave, or 15 s pass', () => {
    const late = label('b2')
    const picked = start(600); picked.focus(row, 0); picked.pick('b1', 1)
    expect(picked.found(late, 2).shown?.id).toBe('b1')
    const stopped = start(300); stopped.focus({ ...row, floors: [2] }, 0); stopped.cancel()
    expect(stopped.found(late, 2).visible).toContain('b1')
    expect(stopped.move(at(600), 3).shown?.id).toBe('b1')
    const left = start(600); left.focus(row, 0); left.move(at(0), 1)
    expect(left.found(late, 2).visible).toContain('b1')
    const old = start(600); old.focus(row, 0)
    expect(old.found(late, 16_000).shown?.id).toBe('b1')
  })
})

describe('the picked row\'s marker', () => {
  it('stays through the flight and at the row, then goes when you leave', () => {
    expect(markerState('coming', 2000, 13, true)).toBe('coming')
    expect(markerState('coming', 10, 18, true)).toBe('there')
    expect(markerState('there', 200, 18, true)).toBe('there')
    expect(markerState('there', 450, 18, true)).toBe('gone')
    expect(markerState('there', 0, 15, true)).toBe('gone')
  })
  it('goes when the flight is stopped short, and is there at once with no flight', () => {
    expect(markerState('coming', 900, 14, false)).toBe('gone')
    expect(markerState('coming', 0, 18, false)).toBe('there')
  })
})

it('takes a picked row for another floor\'s only when its own is known', () => {
  expect(mayBeOn({ floorId: 'a3' }, 'a3', floors)).toBe(true)
  expect(mayBeOn({ floorId: 'a3' }, 'a1', floors)).toBe(false)
  expect(mayBeOn({ floors: [2, 3] }, 'a3', floors)).toBe(true)
  expect(mayBeOn({ floors: [2] }, 'a1', floors)).toBe(false)
  expect(mayBeOn({}, 'a1', floors)).toBe(true)
})

describe('a floor known by its sign', () => {
  it('is found by that sign: OpenStreetMap\'s 3.5 is the plan\'s 3A', () => {
    const mezzanine = { ...floor('a', 4), id: 'a3A', name: '3A' }
    const f = new AirportFloors()
    f.load([...floors, mezzanine], both, 0)
    f.move(at(0), 0)
    expect(f.focus({ ...at(0), floors: [3.5], signs: { 3.5: '3A' }, belongs: (s) => s.id === 'a' }, 0).shown?.name).toBe('3A')
    expect(mayBeOn({ floors: [3.5], signs: { 3.5: '3A' } }, 'a3A', [...floors, mezzanine])).toBe(true)
    expect(mayBeOn({ floors: [3.5], signs: { 3.5: '3A' } }, 'a3', [...floors, mezzanine])).toBe(false)
  })
})
