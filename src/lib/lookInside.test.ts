import { describe, expect, it } from 'vitest'
import { lookInsideSpots } from './lookInside'

describe('"Look Inside"', () => {
  it('is on each terminal once, by the name people use, and never on a car park', () => {
    const at = { latitude: 40.64, longitude: -73.78 }
    const spots = lookInsideSpots([{ id: 'a', name: 'JFK Terminal 4', ...at }, { id: 'b', name: 'JFK Terminal 4', ...at }, { id: 'c', name: 'TWA Hotel', ...at }, { id: 'd', name: 'Parking', ...at }, { id: 'e', name: '', ...at }])
    expect(spots.features.map((f) => f.properties.name)).toEqual(['Terminal 4', 'TWA Hotel'])
    expect(spots.features[0].geometry.coordinates).toEqual([-73.78, 40.64])
  })
})
