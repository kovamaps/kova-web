// How a station's, mall's or stadium's plan (venuePlan.ts) is drawn: the airports' colours and badges,
// on OpenStreetMap shapes.
import type { ExpressionSpecification, Map as MapboxMap } from 'mapbox-gl'
import { BADGE_COLOR, GATE_PLATE, PALETTE, VARIANTS, addImages, badgeId } from './indoorLayers'
import { GATE_INK } from './mapboxIndoor'
import { addBelowLabels } from './mapStyle'

type Exp = ExpressionSpecification
export const STATION_SRC = 'indoor'
export const STATION_LAYERS = ['indoor-fill', 'indoor-tracks', 'indoor-outline', 'indoor-stairs', 'indoor-track-names', 'indoor-dots', 'indoor-poi-labels', 'indoor-gates']
/** Layers a tap opens a place from. */
export const STATION_TAP_LAYERS = ['indoor-dots', 'indoor-poi-labels', 'indoor-gates']

const zoomed = (...stops: unknown[]): Exp => ['interpolate', ['linear'], ['zoom'], ...stops] as unknown as Exp
const badge: Exp = ['coalesce', ['get', 'badge'], '']
const kind = (k: string): Exp => ['==', ['get', 'kind'], k]
const colour = ['match', badge, ...Object.entries({ ...BADGE_COLOR, ...Object.fromEntries(VARIANTS.map((v) => [v.id, BADGE_COLOR[v.kind]])) }).flat(), BADGE_COLOR.service] as unknown as Exp
const isPoint: Exp = ['==', ['geometry-type'], 'Point']
/** Lifts and restrooms are told by their badge; the rest by name, and a lift by the tracks it goes to. */
const wordless: Exp = ['all', ['match', badge, ['restroom', 'elevator', 'parking'], true, false], ['!=', ['slice', ['coalesce', ['get', 'name'], ''], 0, 6], 'Tracks']]

/** Puts the layers on a style, or redraws them for day or night. */
export function installStation(map: MapboxMap, dark: boolean) {
  const p = dark ? PALETTE.dark : PALETTE.light
  addImages(map)
  for (const id of STATION_LAYERS) if (map.getLayer(id)) map.removeLayer(id)
  if (!map.getSource(STATION_SRC)) map.addSource(STATION_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  const add = (layer: object, slot: 'middle' | 'top' = 'middle') => {
    const spec = { source: STATION_SRC, ...layer } as Parameters<typeof addBelowLabels>[1]
    // Under our own route lines.
    if (slot === 'middle' && map.getLayer('alt-casing')) map.addLayer({ ...spec, slot } as typeof spec, 'alt-casing')
    else addBelowLabels(map, spec, undefined, slot)
  }
  add({
    id: 'indoor-fill', type: 'fill', filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'kind'], 'wall']],
    layout: { 'fill-sort-key': ['match', ['get', 'kind'], 'footprint', 0, 'area', 1, 'corridor', 2, 'platform', 3, 4] },
    paint: {
      'fill-color': ['case', kind('footprint'), p.structure, kind('platform'), dark ? '#7f93bd' : '#c6d2ec', ['any', kind('corridor'), kind('area')], p.corridor, ['==', badge, 'restroom'], p.restroom, ['==', badge, 'security'], p.security, p.room],
      'fill-emissive-strength': 1,
    },
  })
  add({ id: 'indoor-tracks', type: 'line', filter: kind('track'), minzoom: 16, paint: { 'line-color': dark ? '#5f6b84' : '#a3a9b5', 'line-width': zoomed(16, 0.8, 19, 2.6), 'line-emissive-strength': 1 } })
  add({
    id: 'indoor-outline', type: 'line', filter: ['any', ['==', ['geometry-type'], 'Polygon'], kind('wall')], layout: { 'line-join': 'round' },
    paint: { 'line-color': ['case', kind('footprint'), p.outline, p.gap], 'line-width': zoomed(16, ['case', kind('footprint'), 1.5, 0.6], 19, ['case', kind('footprint'), 3, 1.5]), 'line-emissive-strength': 1 },
  })
  add({ id: 'indoor-stairs', type: 'line', filter: kind('stairs'), minzoom: 16.5, paint: { 'line-color': dark ? '#dfe6f5' : '#8b8f99', 'line-width': zoomed(16.5, 2, 19, 7), 'line-dasharray': [0.25, 0.25], 'line-emissive-strength': 1 } })
  add({
    id: 'indoor-track-names', type: 'symbol', filter: ['all', kind('track'), ['!=', ['get', 'name'], '']], minzoom: 17,
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 260, 'text-field': ['get', 'name'], 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-size': 10.5, 'text-padding': 4 },
    paint: { 'text-color': dark ? '#b9c4da' : '#5b6270', 'text-halo-color': p.halo, 'text-halo-width': 1.25, 'text-emissive-strength': 1 },
  }, 'top')
  add({
    id: 'indoor-dots', type: 'circle', filter: ['all', isPoint, ['!=', badge, '']], minzoom: 16,
    paint: { 'circle-color': colour, 'circle-radius': zoomed(16, 2, 18, 3.5), 'circle-stroke-color': dark ? 'rgba(26, 26, 26, 0.6)' : '#ffffff', 'circle-stroke-width': 0.8, 'circle-emissive-strength': 1 },
  }, 'top')
  add({
    id: 'indoor-poi-labels', type: 'symbol', filter: ['all', isPoint, ['!=', ['get', 'kind'], 'gate'], ['!=', ['get', 'kind'], 'footprint'], ['any', ['!=', badge, ''], ['!=', ['get', 'name'], '']]], minzoom: 16.4,
    layout: {
      'icon-image': ['case', ['==', badge, ''], '', ['concat', badgeId(''), badge]], 'icon-size': zoomed(16, 0.8, 19, 1.1), 'icon-padding': 1,
      'symbol-sort-key': ['match', badge, ['restroom', 'info', 'checkin'], 0, ['elevator'], 3, [''], 2, 1],
      'text-field': ['case', wordless, '', ['get', 'name']], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': zoomed(16, 11, 19, 14),
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': ['case', ['==', badge, ''], 0, 1.05], 'text-max-width': 7, 'text-justify': 'auto', 'text-padding': 1, 'text-optional': true,
    },
    paint: { 'icon-emissive-strength': 1, 'text-emissive-strength': 1, 'text-color': dark ? '#ffffff' : '#404040', 'text-halo-color': p.halo, 'text-halo-width': 1.25 },
  }, 'top')
  add({
    id: 'indoor-gates', type: 'symbol', filter: ['all', isPoint, kind('gate'), ['!=', ['get', 'name'], '']], minzoom: 16,
    layout: { 'icon-image': GATE_PLATE, 'icon-text-fit': 'both', 'icon-text-fit-padding': [1, 2, 1, 2], 'text-field': ['get', 'name'], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': 12 },
    paint: { 'text-color': GATE_INK, 'icon-emissive-strength': 1, 'text-emissive-strength': 1 },
  }, 'top')
}
