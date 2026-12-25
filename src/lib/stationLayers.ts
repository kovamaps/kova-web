// How a station's, mall's or stadium's plan (venuePlan.ts) is drawn: the airports' colours and badges,
// on OpenStreetMap shapes.
import type { ExpressionSpecification, Map as MapboxMap } from 'mapbox-gl'
import { BADGE_COLOR, GATE_PLATE, LABEL, PALETTE, TRACK_PLATE, UNIT_TINT, VARIANTS, addImages, badgeId, reducedMotion } from './indoorLayers'
import { GATE_INK } from './mapboxIndoor'
import { addBelowLabels } from './mapStyle'

type Exp = ExpressionSpecification
export const STATION_SRC = 'indoor'
export const STATION_LAYERS = ['indoor-veil', 'indoor-fill', 'indoor-tracks', 'indoor-outline', 'indoor-stairs', 'indoor-track-names', 'indoor-dots', 'indoor-areas', 'indoor-poi-labels', 'indoor-platforms', 'indoor-gates']
/** Layers a tap opens a place from. */
export const STATION_TAP_LAYERS = ['indoor-dots', 'indoor-areas', 'indoor-poi-labels', 'indoor-platforms', 'indoor-gates']

const VEIL_SRC = 'indoor-veil'
const EVERYWHERE: GeoJSON.Polygon = { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]] }
const zoomed = (...stops: unknown[]): Exp => ['interpolate', ['linear'], ['zoom'], ...stops] as unknown as Exp
const badge: Exp = ['coalesce', ['get', 'badge'], '']
const kind = (k: string): Exp => ['==', ['get', 'kind'], k]
const colour = ['match', badge, ...Object.entries({ ...BADGE_COLOR, ...Object.fromEntries(VARIANTS.map((v) => [v.id, BADGE_COLOR[v.kind]])) }).flat(), BADGE_COLOR.service] as unknown as Exp
const isPoint: Exp = ['==', ['geometry-type'], 'Point']
/** Lifts and restrooms are told by their badge; the rest by name, and a lift by the tracks it goes to. */
const wordless: Exp = ['all', ['match', badge, ['restroom', 'elevator', 'parking'], true, false], ['!=', ['slice', ['coalesce', ['get', 'name'], ''], 0, 6], 'Tracks']]
const name: Exp = ['coalesce', ['get', 'name'], '']
/** A platform, or the way down to a track ("Track 23"): a sign, not a room. */
const isTrack: Exp = ['any', ['==', ['slice', name, 0, 6], 'Track '], ['==', ['slice', name, 0, 9], 'Platform ']]
/** Its number alone where there is no room for the word: Grand Central has forty in a row. */
const trackSign = ['step', ['zoom'], ['case', ['==', ['slice', name, 0, 6], 'Track '], ['slice', name, 6], name], 18.2, name] as unknown as Exp
const badges = (kinds: string[]): Exp => ['match', badge, kinds, true, false]
const FOOD = ['food', 'coffee', 'bar'], SHOP = ['shop', 'books']

/** Maps showing a floor below the street. */
const underground = new WeakSet<MapboxMap>()
const veiled = (map: MapboxMap, dark: boolean): Exp => zoomed(15.8, 0, 16.3, underground.has(map) ? (dark ? 0.62 : 0.68) : 0)
/** Below the street the streets fall back, and platforms aren't read as more roads. Remembered for the
 *  next style load. */
export function setUnderground(map: MapboxMap, on: boolean, dark: boolean) {
  if (on) underground.add(map)
  else underground.delete(map)
  if (map.getLayer('indoor-veil')) map.setPaintProperty('indoor-veil', 'fill-opacity', veiled(map, dark))
}

/** Puts the layers on a style, or redraws them for day or night. */
export function installStation(map: MapboxMap, dark: boolean) {
  const p = dark ? PALETTE.dark : PALETTE.light, label = dark ? LABEL.dark : LABEL.light
  addImages(map)
  for (const id of STATION_LAYERS) if (map.getLayer(id)) map.removeLayer(id)
  if (!map.getSource(STATION_SRC)) map.addSource(STATION_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  if (!map.getSource(VEIL_SRC)) map.addSource(VEIL_SRC, { type: 'geojson', data: EVERYWHERE })
  const add = (layer: object, slot: 'middle' | 'top' = 'middle') => {
    const spec = { source: STATION_SRC, ...layer } as Parameters<typeof addBelowLabels>[1]
    // Under our own route lines.
    if (slot === 'middle' && map.getLayer('alt-casing')) map.addLayer({ ...spec, slot } as typeof spec, 'alt-casing')
    else addBelowLabels(map, spec, undefined, slot)
  }
  add({
    id: 'indoor-veil', type: 'fill', source: VEIL_SRC, minzoom: 15.8,
    paint: { 'fill-color': dark ? '#161c2a' : '#f3f4f8', 'fill-antialias': false, 'fill-emissive-strength': 1, 'fill-opacity': veiled(map, dark), 'fill-opacity-transition': { duration: reducedMotion() ? 0 : 300, delay: 0 } },
  })
  const tint = dark ? [] : [badges(FOOD), UNIT_TINT.food, badges(SHOP), UNIT_TINT.shop, badges(['medical']), UNIT_TINT.medical]
  add({
    id: 'indoor-fill', type: 'fill', filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'kind'], 'wall']],
    layout: { 'fill-sort-key': ['match', ['get', 'kind'], 'footprint', 0, 'area', 1, 'corridor', 2, 'platform', 3, 4] },
    paint: {
      'fill-color': ['case', kind('footprint'), p.structure, kind('platform'), dark ? '#7f93bd' : '#c9d6f0', ['any', kind('corridor'), kind('area')], p.corridor, ['==', badge, 'restroom'], p.restroom, ['==', badge, 'security'], p.security, ...tint, p.room],
      'fill-emissive-strength': 1,
    },
  })
  add({ id: 'indoor-tracks', type: 'line', filter: kind('track'), minzoom: 16, layout: { 'line-cap': 'round' }, paint: { 'line-color': dark ? '#68758f' : '#b1b7c5', 'line-width': zoomed(16, 0.6, 19, 2.4), 'line-opacity': zoomed(16, 0, 16.4, 1), 'line-emissive-strength': 1 } })
  add({
    id: 'indoor-outline', type: 'line', filter: ['any', ['==', ['geometry-type'], 'Polygon'], kind('wall')], layout: { 'line-join': 'round' },
    paint: { 'line-color': ['case', kind('footprint'), p.outline, kind('platform'), dark ? '#a9b9de' : '#9fb2dc', p.gap], 'line-width': zoomed(16, ['case', kind('footprint'), 1.2, 0.5], 19, ['case', kind('footprint'), 2.4, 1.3]), 'line-emissive-strength': 1 },
  })
  add({ id: 'indoor-stairs', type: 'line', filter: kind('stairs'), minzoom: 16.5, paint: { 'line-color': dark ? '#dfe6f5' : '#9aa0ae', 'line-width': zoomed(16.5, 2, 19, 7), 'line-dasharray': [0.25, 0.25], 'line-opacity': zoomed(16.5, 0, 16.8, 1), 'line-emissive-strength': 1 } })
  add({
    id: 'indoor-track-names', type: 'symbol', filter: ['all', kind('track'), ['!=', name, '']], minzoom: 17.6,
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-field': name, 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-size': 10, 'text-padding': 12 },
    paint: { 'text-color': dark ? '#b9c4da' : '#7b8294', 'text-halo-color': p.halo, 'text-halo-width': 1.25, 'text-emissive-strength': 1 },
  }, 'top')
  add({
    id: 'indoor-dots', type: 'circle', filter: ['all', isPoint, ['!=', badge, '']], minzoom: 16,
    paint: { 'circle-color': colour, 'circle-radius': zoomed(16, 1.8, 18, 3.5), 'circle-opacity': zoomed(16, 0, 16.3, 1), 'circle-stroke-opacity': zoomed(16, 0, 16.3, 1), 'circle-stroke-color': dark ? 'rgba(26, 26, 26, 0.6)' : '#ffffff', 'circle-stroke-width': 0.8, 'circle-emissive-strength': 1 },
  }, 'top')
  const words = { 'text-emissive-strength': 1, 'text-halo-color': p.halo, 'text-halo-width': 1.4 }
  add({
    // Halls and passages: said quietly, so the places in them stand out.
    id: 'indoor-areas', type: 'symbol', filter: ['all', isPoint, ['==', badge, ''], ['!=', name, ''], ['!', ['match', ['get', 'kind'], ['gate', 'footprint', 'platform'], true, false]], ['!', isTrack]], minzoom: 16.6,
    layout: { 'text-field': name, 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-size': zoomed(16.6, 10.5, 19, 13.5), 'text-letter-spacing': 0.02, 'text-max-width': 8, 'text-padding': 4 },
    paint: { ...words, 'text-color': dark ? '#d3dbea' : '#667085', 'text-opacity': zoomed(16.6, 0, 16.85, 1) },
  }, 'top')
  add({
    id: 'indoor-poi-labels', type: 'symbol', filter: ['all', isPoint, ['!=', ['get', 'kind'], 'gate'], ['!=', badge, '']], minzoom: 16.4,
    layout: {
      'icon-image': ['concat', badgeId(''), badge], 'icon-size': zoomed(16, 0.8, 19, 1.1), 'icon-padding': 1,
      'symbol-sort-key': ['match', badge, ['restroom', 'info', 'checkin'], 0, ['elevator'], 3, 1],
      'text-field': ['case', wordless, '', name], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': zoomed(16, 11, 19, 14),
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 1.05, 'text-max-width': 7, 'text-justify': 'auto', 'text-padding': 1, 'text-optional': true,
    },
    paint: { ...words, 'icon-emissive-strength': 1, 'icon-opacity': zoomed(16.4, 0, 16.65, 1), 'text-opacity': zoomed(16.4, 0, 16.65, 1), 'text-color': ['case', badges(FOOD), label.food, badges(SHOP), label.shop, label.other] },
  }, 'top')
  add({
    id: 'indoor-platforms', type: 'symbol', filter: ['all', isPoint, ['==', badge, ''], ['!=', name, ''], ['any', kind('platform'), isTrack]], minzoom: 16.2,
    layout: { 'icon-image': TRACK_PLATE, 'icon-text-fit': 'both', 'icon-text-fit-padding': [1, 2, 1, 2], 'icon-padding': 2, 'text-field': trackSign, 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': zoomed(16.2, 9.5, 19, 12.5), 'text-max-width': 12, 'text-padding': 2 },
    paint: { 'text-color': '#ffffff', 'icon-emissive-strength': 1, 'text-emissive-strength': 1, 'icon-opacity': zoomed(16.2, 0, 16.45, 1), 'text-opacity': zoomed(16.2, 0, 16.45, 1) },
  }, 'top')
  add({
    id: 'indoor-gates', type: 'symbol', filter: ['all', isPoint, kind('gate'), ['!=', ['get', 'name'], '']], minzoom: 16,
    layout: { 'icon-image': GATE_PLATE, 'icon-text-fit': 'both', 'icon-text-fit-padding': [1, 2, 1, 2], 'text-field': ['get', 'name'], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': 12 },
    paint: { 'text-color': GATE_INK, 'icon-emissive-strength': 1, 'text-emissive-strength': 1 },
  }, 'top')
}
