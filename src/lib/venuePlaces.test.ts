import { describe, expect, it } from 'vitest'
import { VENUE_LABEL_MAKI, samePlaces, venueCircle, venuePlaceCategory, venuePlaces } from './venuePlaces'

const mk = { name: 'Magic Kingdom', shortName: 'Magic Kingdom', latitude: 28.4188, longitude: -81.5812, radius: 650 }
const pt = (lng: number, lat: number, properties: Record<string, unknown>) => ({ properties, geometry: { type: 'Point' as const, coordinates: [lng, lat] } })

describe('venue places', () => {
  it('sorts tile places into Browse categories, rides included', () => {
    expect(venuePlaceCategory({ class: 'food_and_drink' })).toBe('food')
    expect(venuePlaceCategory({ class: 'store_like' })).toBe('shops')
    expect(venuePlaceCategory({ class: 'park_like', maki: 'amusement-park' })).toBe('attractions')
    expect(venuePlaceCategory({ class: 'arts_and_entertainment', maki: 'theatre' })).toBe('attractions')
    expect(venuePlaceCategory({ class: 'visitor_amenities' })).toBe('services')
    expect(venuePlaceCategory({ class: 'building' })).toBeNull()
  })

  it('keeps named places inside the venue, once each, without the venue itself', () => {
    const places = venuePlaces([
      pt(-81.5812, 28.4192, { name: 'Cinderella Castle', class: 'landmark', maki: 'castle' }),
      pt(-81.5810, 28.4190, { name: "Cinderella's Royal Table", class: 'food_and_drink' }),
      pt(-81.5809, 28.4191, { name: "Cinderella's Royal Table", class: 'food_and_drink' }),
      pt(-81.5812, 28.4188, { name: 'Magic Kingdom', class: 'park_like', maki: 'amusement-park' }),
      pt(-81.5600, 28.4188, { name: 'Far away café', class: 'food_and_drink' }),
      pt(-81.5811, 28.4189, { class: 'store_like' }),
    ], mk)
    expect(places.map((p) => [p.name, p.category])).toEqual([['Cinderella Castle', 'attractions'], ["Cinderella's Royal Table", 'food']])
  })

  it('draws a closed circle of the venue radius', () => {
    const ring = venueCircle(mk).coordinates[0]
    expect(ring[0]).toEqual(ring[ring.length - 1])
    expect(Math.abs(ring[12][1] - mk.latitude) * 111320).toBeCloseTo(650, -1)
  })
})

describe('venue places: branches and classes', () => {
  const venue = { name: 'V', shortName: 'V', latitude: 40.644, longitude: -73.783, radius: 1500 }
  const pt = (name: string, lon: number, lat: number, cls = 'food_and_drink') => ({ properties: { name, class: cls }, geometry: { type: 'Point', coordinates: [lon, lat] } as GeoJSON.Geometry })
  it('keeps two branches of one name far apart, merges tile duplicates', () => {
    const out = venuePlaces([pt('Starbucks', -73.783, 40.644), pt('Starbucks', -73.78301, 40.64401), pt('Starbucks', -73.79, 40.645)], venue)
    expect(out).toHaveLength(2)
    expect(out[0].key).toBe('starbucks@40.6440,-73.7830')
    expect(new Set(out.map((p) => p.key)).size).toBe(2)
  })
  it('lists sport and motorist places', () => {
    expect(venuePlaceCategory({ class: 'sport_and_leisure' })).toBe('attractions')
    expect(venuePlaceCategory({ class: 'motorist' })).toBe('travel')
  })
  it('gives a branch the same key whichever tile shows it, and a refresh after a tile shift is a change', () => {
    const a = pt('Starbucks', -73.783, 40.644), b = pt('Starbucks', -73.79, 40.645)
    const onlyA = venuePlaces([a], venue), onlyB = venuePlaces([b], venue), both = venuePlaces([b, a], venue)
    expect(onlyA[0].key).not.toBe(onlyB[0].key)
    expect(both.map((p) => p.key).sort()).toEqual([onlyA[0].key, onlyB[0].key].sort())
    expect(samePlaces(onlyA, onlyB)).toBe(false)
    expect(samePlaces(onlyA, venuePlaces([a], venue))).toBe(true)
  })
  it('labels every maki the list accepts', () => {
    for (const maki of VENUE_LABEL_MAKI) expect(venuePlaceCategory({ class: 'general', maki })).not.toBeNull()
  })
})
