import mapboxgl, { type GeoJSONSource, type Map as MapboxMap } from 'mapbox-gl'
import { useEffect, useRef } from 'react'
import { addBelowLabels, setOwnStations, streetsSource } from '../lib/mapStyle'
import { onOwnTap } from '../lib/ownTaps'
import { cityIndex, inkOn, isBullet, lineFeatures, loadCity, overlaps, stationFeatures, type CityEntry, type CityStation, type TransitCity } from '../lib/transitCities'
import { busFeatures, loadBuses } from '../lib/busRoutes'
import { imageOptions, transitImage } from '../lib/transitIcons'
import { BUS_ROUTES, CITY_LINES, CITY_STATIONS, STATION_TAP, TRANSIT_ZOOM, fallbackFilters, transitLayers } from '../lib/transitLayers'
import { BUS_CELL, BUS_MIN_ZOOM, LINE_MIN_ZOOM, MODE_COLOR, RAIL_CELL, STATION_MIN_ZOOM, cellsIn, linesIn, stopsIn, type TransitLine, type TransitStop } from '../lib/transitNetwork'
import type { Place } from '../lib/types'

const LINES = 'kova-transit-lines', STOPS = 'kova-transit-stops'
const LAYERS = ['kova-transit-line-casing', 'kova-transit-line', 'kova-transit-stop', 'kova-transit-stop-label']
const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

/** Rail lines, stations and (at street zoom) bus stops from our own transit tables, as on iPhone. */
export function attachTransit(map: MapboxMap, dark = false) {
  let generation = 0
  const ensure = () => {
    if (!map.isStyleLoaded()) return false
    for (const id of [LINES, STOPS]) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty })
    if (!map.getLayer(LAYERS[0])) {
      addBelowLabels(map, { id: LAYERS[0], type: 'line', source: LINES, minzoom: LINE_MIN_ZOOM, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': dark ? '#10141d' : '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.5, 14, 6], 'line-emissive-strength': 1 } }, 'alt-casing')
      addBelowLabels(map, { id: LAYERS[1], type: 'line', source: LINES, minzoom: LINE_MIN_ZOOM, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.2, 14, 3.5], 'line-emissive-strength': 1 } }, 'alt-casing')
      addBelowLabels(map, { id: LAYERS[2], type: 'circle', source: STOPS, paint: { 'circle-radius': ['case', ['==', ['get', 'mode'], 'bus'], 3.5, 5], 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': ['case', ['==', ['get', 'mode'], 'bus'], 2, 2.5], 'circle-emissive-strength': 1 } }, undefined, 'top')
      addBelowLabels(map, { id: LAYERS[3], type: 'symbol', source: STOPS, filter: ['any', ['!=', ['get', 'mode'], 'bus'], ['>=', ['zoom'], 17]], layout: { 'text-field': ['get', 'name'], 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-size': 11.5, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 9, 'text-optional': true }, paint: { 'text-color': dark ? '#f2f5fa' : ['get', 'color'], 'text-halo-color': dark ? '#151a26' : '#ffffff', 'text-halo-width': 1.4, 'text-emissive-strength': 1 } } as never, undefined, 'top')
    }
    return true
  }
  const refresh = async () => {
    const current = ++generation
    if (!ensure()) { map.once('idle', run); return }
    const z = map.getZoom(), b = map.getBounds()
    if (!b || z < LINE_MIN_ZOOM) { (map.getSource(LINES) as GeoJSONSource).setData(empty); (map.getSource(STOPS) as GeoJSONSource).setData(empty); return }
    const box = { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }
    const rail = cellsIn(box, RAIL_CELL, 9)
    try {
      const [lines, stations, buses] = await Promise.all([
        Promise.all(rail.map(linesIn)).then((x) => x.flat()),
        z >= STATION_MIN_ZOOM ? Promise.all(rail.map((c) => stopsIn(c, false))).then((x) => x.flat()) : Promise.resolve([] as TransitStop[]),
        z >= BUS_MIN_ZOOM ? Promise.all(cellsIn(box, BUS_CELL, 16).map((c) => stopsIn(c, true))).then((x) => x.flat()) : Promise.resolve([] as TransitStop[]),
      ])
      if (current !== generation || !ensure()) return
      const unique = <T extends { id: string }>(xs: T[]) => [...new globalThis.Map(xs.map((x) => [x.id, x])).values()]
      ;(map.getSource(LINES) as GeoJSONSource).setData({ type: 'FeatureCollection', features: unique<TransitLine>(lines).map((l) => ({ type: 'Feature', properties: { name: l.name, color: l.color ?? MODE_COLOR[l.mode] ?? MODE_COLOR.rail }, geometry: { type: 'LineString', coordinates: l.path } })) })
      ;(map.getSource(STOPS) as GeoJSONSource).setData({ type: 'FeatureCollection', features: unique<TransitStop>([...stations, ...buses]).map((s) => ({ type: 'Feature', properties: { name: s.name, mode: s.mode, color: MODE_COLOR[s.mode] ?? MODE_COLOR.bus }, geometry: { type: 'Point', coordinates: [s.longitude, s.latitude] } })) })
    } catch { /* offline or switched off; leave what is drawn */ }
  }
  const run = () => { void refresh() }
  map.on('moveend', run)
  map.on('style.load', run)
  run()
  return () => {
    ++generation
    map.off('moveend', run); map.off('style.load', run); map.off('idle', run)
    try { for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id); for (const id of [LINES, STOPS]) if (map.getSource(id)) map.removeSource(id) } catch { /* map gone */ }
  }
}

const KIND = { metro: 'Subway or metro', rail: 'Rail', light_rail: 'Light rail', monorail: 'Monorail', tram: 'Tram', ferry: 'Ferry' } as const

/** A tapped station: its name, every line that calls, and whose they are. */
export function stationCard(s: CityStation, onDetails?: () => void): HTMLElement {
  const el = document.createElement('div')
  el.className = 'station-card'
  el.setAttribute('role', 'group')
  el.setAttribute('aria-label', `${s.name} station`)
  const add = (className: string, text: string) => { const d = document.createElement('div'); d.className = className; d.textContent = text; el.append(d); return d }
  add('station-name', s.name)
  if (s.lines.length) {
    const row = add('station-lines', '')
    const seen = new Set<string>()
    for (const [ref, colour] of s.lines) {
      const text = ref || KIND[s.mode]
      if (seen.has(text + colour)) continue
      seen.add(text + colour)
      const chip = document.createElement('span')
      chip.className = isBullet(text) ? 'bullet' : 'pill'
      chip.style.background = colour
      chip.style.color = inkOn(colour)
      chip.textContent = text
      row.append(chip)
    }
  }
  add('station-sub', [KIND[s.mode], s.networks.slice(0, 3).join(', ')].filter(Boolean).join(' · '))
  if (onDetails) {
    const more = document.createElement('button')
    more.type = 'button'
    more.className = 'link'
    more.textContent = 'Place details'
    more.addEventListener('click', onDetails)
    el.append(more)
  }
  return el
}

/** Coloured lines, badged stations and bus routes of the cities on screen, and the tiles' own where no city
 *  of ours is drawn. */
export function attachCityTransit(map: MapboxMap, dark: boolean, openPlace: () => ((p: Place) => void) | undefined) {
  let live = true
  let cities: CityEntry[] = []
  // Two clocks: every move of the map asks for its cities anew and stops theirs, but never the list's.
  let retry: ReturnType<typeof setTimeout> | undefined, retryIndex: ReturnType<typeof setTimeout> | undefined
  let ids: string[] = []
  const loaded = new globalThis.Map<string, TransitCity>()
  let shown = '', busesShown = ''
  const buses = new globalThis.Map<string, GeoJSON.Feature[]>()
  const popup = new mapboxgl.Popup({ offset: 14, maxWidth: '280px', className: 'camera-popup' })
  const drawn = () => cities.flatMap(({ id, box }) => { const c = loaded.get(id); return c ? [{ box, lines: c.lines }] : [] })
  const push = () => {
    const on = [...loaded.values()]
    ;(map.getSource(CITY_LINES) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: on.flatMap(lineFeatures) })
    ;(map.getSource(CITY_STATIONS) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: on.flatMap(stationFeatures) })
  }
  const pushBuses = () => (map.getSource(BUS_ROUTES) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [...buses.values()].flat() })
  const ensure = () => {
    if (!live) return
    try {
      if (!map.getStyle()) return
      for (const id of [CITY_LINES, CITY_STATIONS, BUS_ROUTES]) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty })
      for (const { layer, slot } of transitLayers(dark, streetsSource(map), drawn())) if (!map.getLayer(layer.id)) { addBelowLabels(map, layer, slot === 'middle' ? 'alt-casing' : undefined, slot); ids.push(layer.id) }
      // The tiles' own keep out of the cities drawn, and only of those: one that hasn't arrived keeps them.
      for (const [id, filter] of Object.entries(fallbackFilters(drawn()))) if (map.getLayer(id)) map.setFilter(id, filter)
      push()
      pushBuses()
    } catch { /* style loading; style.load runs it again */ }
  }
  const clear = () => { try { for (const id of [...ids].reverse()) if (map.getLayer(id)) map.removeLayer(id) } catch { /* map gone */ } ids = [] }
  const refresh = async () => {
    clearTimeout(retry)
    const b = map.getBounds()
    if (!b || map.getZoom() < TRANSIT_ZOOM.lines) return
    const box = { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }
    const wanted = cities.filter((c) => overlaps(c, box)).slice(0, 4)
    const got = await Promise.all(wanted.map((c) => loadCity(c.id)))
    if (!live) return
    if (got.includes(null)) retry = setTimeout(run, 31_000)
    got.forEach((c) => { if (c) { loaded.delete(c.id); loaded.set(c.id, c) } })
    // The last few cities stay drawn, so coming back to one is instant.
    while (loaded.size > 6) loaded.delete(loaded.keys().next().value!)
    const key = [...loaded.keys()].sort().join()
    if (key !== shown) { shown = key; ensure() }
    // Bus routes are a bigger file each, so only once the map is close enough for them.
    if (map.getZoom() < TRANSIT_ZOOM.busRoutes - 0.5) return
    const running = await Promise.all(wanted.map((c) => loadBuses(c.id)))
    if (!live) return
    if (running.includes(null)) { clearTimeout(retry); retry = setTimeout(run, 31_000) }
    for (const c of running) if (c && !buses.has(c.id)) buses.set(c.id, busFeatures(c))
    while (buses.size > 4) buses.delete([...buses.keys()].find((id) => !wanted.some((c) => c.id === id)) ?? buses.keys().next().value!)
    const drawn = [...buses.keys()].sort().join()
    if (drawn !== busesShown) { busesShown = drawn; pushBuses() }
  }
  const run = () => void refresh()
  const missing = (e: { id: string }) => {
    if (map.hasImage(e.id)) return
    const data = transitImage(e.id)
    if (data) map.addImage(e.id, data, imageOptions(e.id))
  }
  const styled = () => { ids = []; ensure() }
  const tap = ([f]: GeoJSON.Feature[]) => {
    const [city, i] = String(f.properties?.id).split('/')
    const s = loaded.get(city)?.stations[Number(i)]
    if (!s) return false
    popup.setLngLat([s.lon, s.lat]).setDOMContent(stationCard(s, openPlace() && (() => { popup.remove(); openPlace()?.({ title: s.name, subtitle: s.networks[0] ?? '', latitude: s.lat, longitude: s.lon, kind: 'transit' }) }))).addTo(map)
    return true
  }
  const offs = STATION_TAP.map((id) => onOwnTap(map, id, tap))
  map.on('styleimagemissing', missing)
  map.on('style.load', styled)
  map.on('moveend', run)
  setOwnStations(map, true)
  const start = () => void cityIndex().then((list) => {
    if (!live) return
    if (!list) { retryIndex = setTimeout(start, 31_000); ensure(); return }
    cities = list
    ensure()
    run()
  })
  start()
  return () => {
    live = false
    clearTimeout(retry)
    clearTimeout(retryIndex)
    offs.forEach((off) => off())
    popup.remove()
    map.off('styleimagemissing', missing)
    map.off('style.load', styled)
    map.off('moveend', run)
    setOwnStations(map, false)
    clear()
    try { for (const id of [CITY_LINES, CITY_STATIONS, BUS_ROUTES]) if (map.getSource(id)) map.removeSource(id) } catch { /* map gone */ }
  }
}

/** The whole Transit layer: coloured lines and badged stations in the cities we have by colour, the
 *  tiles' rails and stops everywhere else, and Kova's own tables for Florida. */
export function TransitLayer({ map, enabled, dark, onOpenPlace }: { map: MapboxMap; enabled: boolean; dark: boolean; onOpenPlace?: (p: Place) => void }) {
  const openPlace = useRef(onOpenPlace)
  openPlace.current = onOpenPlace
  useEffect(() => { if (enabled) return attachTransit(map, dark) }, [map, enabled, dark])
  useEffect(() => { if (enabled) return attachCityTransit(map, dark, () => openPlace.current) }, [map, enabled, dark])
  return null
}
