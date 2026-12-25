// How the Transit layer is drawn. Where we know a city's lines by colour (transitCities.ts) those are
// drawn, side by side where they share a corridor. Everywhere else, and for entrances, ferries and bus
// stops, it is Mapbox's own street tiles, which have the world's rails and stops but no line colours.
import type { ExpressionSpecification, LayerSpecification } from 'mapbox-gl'
import { BUS_COLOUR, BUS_PLATE, ROW, STOPS, STOP_ICON } from './transitIcons'
import type { CityEntry, CityLine } from './transitCities'

type Exp = ExpressionSpecification
export const CITY_LINES = 'kova-city-lines', CITY_STATIONS = 'kova-city-stations', BUS_ROUTES = 'kova-bus-routes'
export const STATION_TAP = ['kova-city-beads', 'kova-city-names', 'kova-city-badges', 'kova-city-kinds']
/** Zooms: lines across a region, station beads across a city, names and bullets in a borough, bus
 *  routes in a neighbourhood, then entrances and bus stops on a street. */
export const TRANSIT_ZOOM = { lines: 8, beads: 11, badges: 12.6, names: 13, trams: 13.5, busRoutes: 13, busNumbers: 13.6, entrances: 15.7, buses: 16.2, busNames: 17.2 }

/** Florida's agencies are in Kova's own tables (transitNetwork.ts), drawn by TransitLayer. */
const FLORIDA: CityEntry['box'] = [24.4, -87.7, 31.01, -79.8]
/** A city whose file has arrived and is drawn. */
export interface DrawnCity { box: CityEntry['box']; lines: Pick<CityLine, 'mode'>[] }
/** Where the tiles' own rails, or ferries, give way to ours: cities drawn that have any, and Florida. */
export function coveredArea(cities: DrawnCity[], ferries = false): GeoJSON.MultiPolygon {
  return { type: 'MultiPolygon', coordinates: [...cities.filter((c) => c.lines.some((l) => (l.mode === 'ferry') === ferries)).map((c) => c.box), FLORIDA].map(([s, w, n, e]) => [[[w, s], [e, s], [e, n], [w, n], [w, s]]]) }
}

const isOne = (key: string, values: string[]): Exp => ['match', ['get', key], values, true, false]
const zoomed = (...stops: number[]): Exp => ['interpolate', ['linear'], ['zoom'], ...stops] as unknown as Exp
/** In over a quarter of a zoom level, not at once. */
const arrive = (zoom: number): Exp => zoomed(zoom, 0, zoom + 0.25, 1)
const FONT = ['DIN Pro Medium', 'Arial Unicode MS Regular'], BOLD = ['DIN Pro Bold', 'Arial Unicode MS Bold']
const NAME = ['coalesce', ['get', 'name_en'], ['get', 'name']] as unknown as Exp

/** Each stop's badge, by the tiles' `mode`. */
const stopKind = ['match', ['get', 'mode'], ['metro_rail'], 'metro', ['tram', 'light_rail', 'funicular', 'monorail'], 'tram', ['ferry'], 'ferry', ['bus'], 'bus', 'rail'] as unknown as Exp
const stopColour = ['match', stopKind, ...(['metro', 'tram', 'ferry', 'bus'] as const).flatMap((k) => [k, STOPS[k].colour]), STOPS.rail.colour] as unknown as Exp

/** The filters of the layers drawn from the tiles, which change as cities arrive and go. */
export function fallbackFilters(cities: DrawnCity[]): Record<'kova-rails' | 'kova-ferries' | 'kova-world-stations', Exp> {
  const off = (ferries: boolean) => ['!', ['within', coveredArea(cities, ferries)]] as unknown as Exp
  return {
    'kova-rails': ['all', isOne('class', ['major_rail', 'minor_rail']), off(false)],
    'kova-ferries': ['all', isOne('class', ['ferry', 'ferry_auto']), off(true)],
    'kova-world-stations': ['all', ['!=', ['get', 'mode'], 'bus'], ['!=', ['get', 'mode'], 'bicycle'], ['!=', ['get', 'stop_type'], 'entrance'], ['any', ['all', ['==', ['get', 'mode'], 'ferry'], off(true)], ['all', ['!=', ['get', 'mode'], 'ferry'], off(false)]]],
  }
}

export type TransitLayerSpec = { layer: LayerSpecification; slot: 'middle' | 'top' }

/** Bottom to top. `streets` is the street tiles' source, or null when the style has none. */
export function transitLayers(dark: boolean, streets: string | null, cities: DrawnCity[]): TransitLayerSpec[] {
  const ink = dark ? '#f2f5fa' : '#22303c', halo = dark ? '#151a26' : '#ffffff'
  const fallback = fallbackFilters(cities)
  const label = { 'text-halo-color': halo, 'text-halo-width': 1.5, 'text-emissive-strength': 1, 'icon-emissive-strength': 1 }
  const notFerry: Exp = ['!=', ['get', 'mode'], 'ferry'], ferry: Exp = ['==', ['get', 'mode'], 'ferry']
  // A commuter railway is drawn a little thinner than the metro it feeds.
  const width = (metro: number[], rail: number[]): Exp => zoomed(...[TRANSIT_ZOOM.lines, 12, 15, 18].flatMap((z, i) => [z, ['match', ['get', 'mode'], ['metro'], metro[i], rail[i]]] as unknown as number[]))
  const lineWidth = width([1.4, 2.6, 4, 6], [0.9, 1.4, 2.4, 4])
  const offset = zoomed(...[[TRANSIT_ZOOM.lines, 0.9, 0.6], [12, 2.6, 1.4], [15, 4.4, 2.7], [18, 6.6, 4.4]].flatMap(([z, metro, rail]) => [z, ['*', ['get', 'side'], ['match', ['get', 'mode'], ['metro'], metro, rail]]] as unknown as number[]))
  const bus = BUS_COLOUR[dark ? 'dark' : 'light']
  const out: TransitLayerSpec[] = []
  const middle = (layer: object) => out.push({ layer: layer as LayerSpecification, slot: 'middle' })
  const top = (layer: object) => out.push({ layer: layer as LayerSpecification, slot: 'top' })
  const round = { 'line-join': 'round', 'line-cap': 'round' }

  // Under every rail line and thinner, and told from one at a glance: dashes on a pale band, which lifts
  // them off the street they run along. Rail lines are solid, with round bullets.
  // Every avenue has one, so they stay in the background until you are close enough to want a bus.
  const shown = (most: number) => zoomed(TRANSIT_ZOOM.busRoutes, 0, TRANSIT_ZOOM.busRoutes + 0.5, most * 0.55, 15.5, most)
  middle({
    id: 'kova-bus-casing', type: 'line', source: BUS_ROUTES, minzoom: TRANSIT_ZOOM.busRoutes, layout: round,
    paint: { 'line-color': dark ? '#0d1420' : '#ffffff', 'line-width': zoomed(13, 2, 15, 4.4, 18, 8.4), 'line-emissive-strength': 1, 'line-opacity': shown(0.9) },
  })
  middle({
    id: 'kova-bus-routes', type: 'line', source: BUS_ROUTES, minzoom: TRANSIT_ZOOM.busRoutes, layout: { 'line-join': 'round' },
    paint: { 'line-color': bus, 'line-width': zoomed(13, 1, 15, 2.2, 18, 4.6), 'line-dasharray': [2.4, 0.9], 'line-emissive-strength': 1, 'line-opacity': shown(1) },
  })
  if (streets) {
    middle({
      id: 'kova-rails', type: 'line', source: streets, 'source-layer': 'road', minzoom: TRANSIT_ZOOM.lines + 1, layout: round,
      filter: fallback['kova-rails'],
      paint: {
        'line-color': ['match', ['get', 'type'], ['subway'], STOPS.metro.colour, ['light_rail', 'tram', 'monorail', 'funicular'], STOPS.tram.colour, STOPS.rail.colour],
        'line-width': zoomed(9, 1, 13, 2, 17, 3.5), 'line-opacity': 0.85, 'line-emissive-strength': 1,
      },
    })
    middle({
      id: 'kova-ferries', type: 'line', source: streets, 'source-layer': 'road', minzoom: TRANSIT_ZOOM.lines + 1, layout: { 'line-join': 'round' },
      filter: fallback['kova-ferries'],
      paint: { 'line-color': STOPS.ferry.colour, 'line-width': zoomed(9, 1, 14, 2), 'line-dasharray': [3, 2], 'line-emissive-strength': 1 },
    })
  }
  // A navy or purple ferry on night water.
  if (dark) middle({ id: 'kova-city-ferry-edge', type: 'line', source: CITY_LINES, filter: ['all', ferry, ['get', 'dim']], minzoom: TRANSIT_ZOOM.lines + 1.5, layout: round, paint: { 'line-color': '#aab3c5', 'line-width': zoomed(9, 2, 14, 4), 'line-opacity': 0.6, 'line-emissive-strength': 1 } })
  middle({ id: 'kova-city-ferries', type: 'line', source: CITY_LINES, filter: ferry, minzoom: TRANSIT_ZOOM.lines + 1.5, layout: { 'line-join': 'round' }, paint: { 'line-color': ['get', 'colour'], 'line-width': zoomed(9, 1, 14, 2), 'line-dasharray': [3, 2], 'line-emissive-strength': 1 } })
  // An edge parts the lines from the roads they follow; at night a black line (London's Northern) gets a pale one.
  middle({ id: 'kova-city-casing', type: 'line', source: CITY_LINES, filter: notFerry, minzoom: TRANSIT_ZOOM.lines + 2, layout: round, paint: { 'line-color': dark ? ['case', ['get', 'dim'], '#aab3c5', '#10141d'] : '#ffffff', 'line-width': width([2.4, 4.2, 6, 8.6], [1.6, 2.2, 3.6, 5.6]), 'line-offset': offset, 'line-opacity': dark ? 0.7 : 0.9, 'line-emissive-strength': 1 } })
  middle({ id: 'kova-city-lines', type: 'line', source: CITY_LINES, filter: notFerry, minzoom: TRANSIT_ZOOM.lines, layout: { ...round, 'line-sort-key': ['match', ['get', 'mode'], ['metro'], 2, ['rail'], 1, 0] }, paint: { 'line-color': ['get', 'colour'], 'line-width': lineWidth, 'line-offset': offset, 'line-emissive-strength': 1 } })

  top({
    // Which buses run here, on a square plate: rail lines have round bullets. Placed last, so a station
    // or a rail line's name wins.
    id: 'kova-bus-numbers', type: 'symbol', source: BUS_ROUTES, filter: ['!=', ['get', 'label'], ''], minzoom: TRANSIT_ZOOM.busNumbers,
    layout: {
      'symbol-placement': 'line', 'symbol-spacing': 340, 'symbol-sort-key': 9,
      'text-field': ['get', 'label'], 'text-font': BOLD, 'text-size': zoomed(13.6, 9, 17, 11.5), 'text-rotation-alignment': 'viewport', 'text-pitch-alignment': 'viewport', 'text-padding': 12,
      'icon-image': BUS_PLATE + (dark ? 'dark' : 'light'), 'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 4, 2, 4], 'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport', 'icon-padding': 12,
    },
    paint: { 'text-color': dark ? '#0d1420' : '#ffffff', 'text-emissive-strength': 1, 'icon-emissive-strength': 1, 'text-opacity': arrive(TRANSIT_ZOOM.busNumbers), 'icon-opacity': arrive(TRANSIT_ZOOM.busNumbers) },
  })
  if (streets) {
    const stop = (extra: Exp) => ['all', ['==', ['coalesce', ['get', 'stop_type'], 'station'], 'stop'], extra]
    top({
      id: 'kova-bus-stops', type: 'symbol', source: streets, 'source-layer': 'transit_stop_label', minzoom: TRANSIT_ZOOM.buses, filter: stop(['==', ['get', 'mode'], 'bus']),
      layout: { 'icon-image': STOP_ICON + 'bus', 'icon-size': zoomed(16, 0.62, 18, 0.9), 'icon-padding': 4, 'symbol-sort-key': 9, 'text-field': ['step', ['zoom'], '', TRANSIT_ZOOM.busNames, NAME], 'text-font': FONT, 'text-size': 11, 'text-anchor': 'left', 'text-offset': [0.9, 0], 'text-justify': 'left', 'text-max-width': 9, 'text-optional': true },
      paint: { ...label, 'text-color': dark ? '#a9cdfb' : '#1f5da8' },
    })
    top({
      id: 'kova-entrances', type: 'symbol', source: streets, 'source-layer': 'transit_stop_label', minzoom: TRANSIT_ZOOM.entrances, filter: ['==', ['get', 'stop_type'], 'entrance'],
      layout: { 'icon-image': STOP_ICON + 'entrance', 'icon-size': zoomed(15.7, 0.6, 18, 0.95), 'icon-padding': 1, 'symbol-sort-key': 5, 'text-field': ['step', ['zoom'], '', 18, ['coalesce', ['get', 'name_en'], ['get', 'name'], '']], 'text-font': FONT, 'text-size': 10.5, 'text-anchor': 'left', 'text-offset': [0.9, 0], 'text-max-width': 9, 'text-optional': true },
      paint: { ...label, 'text-color': ink },
    })
    top({
      id: 'kova-world-stations', type: 'symbol', source: streets, 'source-layer': 'transit_stop_label', minzoom: TRANSIT_ZOOM.beads - 0.5,
      filter: fallback['kova-world-stations'],
      layout: { 'icon-image': ['concat', STOP_ICON, stopKind], 'icon-size': zoomed(10.5, 0.55, 14, 0.85, 17, 1.05), 'icon-padding': 1, 'symbol-sort-key': ['coalesce', ['get', 'filterrank'], 3], 'text-field': ['step', ['zoom'], '', TRANSIT_ZOOM.badges - 0.6, NAME], 'text-font': BOLD, 'text-size': zoomed(12, 10.5, 16, 13), 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.95, 'text-justify': 'auto', 'text-max-width': 9, 'text-optional': true },
      paint: { ...label, 'text-color': dark ? ink : stopColour },
    })
  }

  // Which line this is, along it: bullets for "A C E", the name for "Babylon".
  top({
    id: 'kova-city-line-badges', type: 'symbol', source: CITY_LINES, filter: ['all', notFerry, ['!=', ['get', 'badges'], '']], minzoom: 10.5, maxzoom: 15.5,
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 320, 'icon-image': ['concat', ROW, ['get', 'badges']], 'icon-size': zoomed(10.5, 0.72, 14, 0.95), 'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport', 'icon-padding': 8, 'symbol-sort-key': 3 },
    paint: { 'icon-emissive-strength': 1, 'icon-opacity': zoomed(10.5, 0, 10.75, 1, 15.25, 1, 15.5, 0) },
  })
  top({
    id: 'kova-city-line-names', type: 'symbol', source: CITY_LINES, filter: ['!=', ['get', 'name'], ''], minzoom: 11.5,
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-field': ['get', 'name'], 'text-font': BOLD, 'text-size': zoomed(11.5, 10, 16, 12.5), 'text-letter-spacing': 0.02, 'text-padding': 10, 'text-max-angle': 30, 'symbol-sort-key': 4 },
    paint: { 'text-color': '#ffffff', 'text-halo-color': ['get', 'colour'], 'text-halo-width': 2.2, 'text-emissive-strength': 1 },
  })
  // Trams stop at every corner: theirs come later.
  const settled = ['any', ['!=', ['get', 'mode'], 'tram'], ['>=', ['zoom'], TRANSIT_ZOOM.trams]]
  top({
    id: 'kova-city-beads', type: 'circle', source: CITY_STATIONS, minzoom: TRANSIT_ZOOM.beads, filter: settled,
    paint: { 'circle-radius': zoomed(11, 1.8, 13, 3.2, 16, 5.5), 'circle-color': '#ffffff', 'circle-stroke-color': dark ? '#0d1017' : '#2a3440', 'circle-stroke-width': zoomed(11, 0.8, 16, 1.8), 'circle-emissive-strength': 1, 'circle-pitch-alignment': 'map', 'circle-opacity': arrive(TRANSIT_ZOOM.beads), 'circle-stroke-opacity': arrive(TRANSIT_ZOOM.beads) },
  })
  const station = { source: CITY_STATIONS, filter: settled }
  top({
    id: 'kova-city-names', type: 'symbol', ...station, minzoom: TRANSIT_ZOOM.names - 0.4,
    layout: { 'symbol-sort-key': ['get', 'rank'], 'text-field': ['get', 'name'], 'text-font': BOLD, 'text-size': zoomed(12.6, 10.5, 16, 13.5), 'text-anchor': 'top', 'text-offset': [0, 0.55], 'text-max-width': 8, 'text-line-height': 1.1, 'text-padding': 2 },
    paint: { ...label, 'text-color': ink, 'text-opacity': arrive(TRANSIT_ZOOM.names - 0.4) },
  })
  // Over the bead, and first to be placed: the lines are what the layer is for.
  top({
    id: 'kova-city-badges', type: 'symbol', source: CITY_STATIONS, filter: ['all', settled, ['!=', ['get', 'badges'], '']], minzoom: TRANSIT_ZOOM.badges,
    layout: { 'symbol-sort-key': ['get', 'rank'], 'icon-image': ['concat', ROW, ['get', 'badges']], 'icon-size': zoomed(12.6, 0.72, 16, 1.1), 'icon-anchor': 'bottom', 'icon-offset': [0, -6], 'icon-padding': 2 },
    paint: { 'icon-emissive-strength': 1, 'icon-opacity': arrive(TRANSIT_ZOOM.badges) },
  })
  top({
    // A station whose lines have no short letters shows what kind it is.
    id: 'kova-city-kinds', type: 'symbol', source: CITY_STATIONS, filter: ['all', settled, ['==', ['get', 'badges'], '']], minzoom: TRANSIT_ZOOM.badges,
    layout: { 'symbol-sort-key': ['get', 'rank'], 'icon-image': ['concat', STOP_ICON, ['match', ['get', 'mode'], ['metro'], 'metro', ['ferry'], 'ferry', ['rail'], 'rail', 'tram']], 'icon-size': zoomed(12.6, 0.65, 16, 1), 'icon-anchor': 'bottom', 'icon-offset': [0, -6], 'icon-padding': 2 },
    paint: { 'icon-emissive-strength': 1, 'icon-opacity': arrive(TRANSIT_ZOOM.badges) },
  })
  return out
}
