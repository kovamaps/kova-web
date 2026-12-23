import { describe, expect, it } from 'vitest'
import { clearOfCard, parseCamera, FIRST_VISIT } from './camera'

describe('last map area', () => {
  it('accepts western, Alaskan and Hawaiian map positions', () => {
    for (const point of [{ latitude: 64.8, longitude: -147.7, zoom: 12 }, { latitude: 21.3, longitude: -157.8, zoom: 14 }, { latitude: 34, longitude: -118.2, zoom: 10 }]) {
      expect(parseCamera(JSON.stringify(point))).toEqual(point)
    }
  })
  it('rejects corrupt or unsafe saved positions', () => {
    for (const raw of [null, '{', 'null', '{}', '{"latitude":91,"longitude":0,"zoom":10}', '{"latitude":20,"longitude":-155,"zoom":100}', '{"latitude":"21","longitude":-155,"zoom":10}']) expect(parseCamera(raw)).toBeNull()
  })
  it('starts new users on a city they can explore, not the whole world', () => {
    expect(FIRST_VISIT.zoom).toBeGreaterThanOrEqual(11)
    expect(parseCamera(JSON.stringify(FIRST_VISIT))).toEqual(FIRST_VISIT)
  })
})

describe('the map beside an open card', () => {
  it('leaves room for the pin above the sheet on every phone, short landscape ones too', () => {
    for (const height of [280, 320, 360, 390, 480, 568, 844]) {
      const c = clearOfCard(640, height, true, 0)
      expect(c.top).toBeLessThanOrEqual(c.bottom)
      expect(c.top).toBeGreaterThanOrEqual(58 + 44)
      expect(c.bottom).toBeLessThan(height * 0.42)
    }
    expect(clearOfCard(390, 844, true, 0).top).toBe(160)
  })
  it('starts past the panel on a wide screen', () => {
    expect(clearOfCard(1000, 800, false, 424)).toEqual({ left: 464, right: 910, top: 80, bottom: 740 })
  })
})
