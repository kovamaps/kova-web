import mapboxgl, { type GeoJSONSource, type Map as MapboxMap } from 'mapbox-gl'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DIRECTORY_AIRPORTS, addPlanLabels, airportRows, canHaveLabel, inRing, isFacilityRow, loadAirport, ownerOf, ringsMeet, terminalDesignation, type AirportData, type DirectoryItem, type PlanLabel } from '../lib/airportDirectory'
import { AirportFloors, NO_FLOORS, floorName, markerState, mayBeOn, planShown, type FloorView } from '../lib/airportFloors'
import { levelText } from '../lib/airportSigns'
import { ALL_SHAPES, shapesOf, type FloorShapes } from '../lib/floorShapes'
import { INDOOR_MIN_ZOOM, cellsIn, loadCell, mergeCells } from '../lib/indoor'
import { AirportLayers, STRUCTURE, describeIndoorPlaces } from '../lib/indoorLayers'
import {
  DIRECTORY_COLOR, INDOOR_SOURCE, INDOOR_TILE_MIN_ZOOM, directoryCategory, isDirectoryPlace, isFacility, metresBetween, parseFloor, placeLabel, parseStructure, uniqueById,
  type DirectoryCategory, type IndoorFloor, type IndoorStructure,
} from '../lib/mapboxIndoor'
import { syncLookInside } from '../lib/lookInside'
import { ensureStreetsProbe, setPlanOver } from '../lib/mapStyle'
import { groundOf, groundOfPlan, syncPlanStreets } from '../lib/planStreets'
import type { Place } from '../lib/types'
import { samePlaces, syncStreetPlaceLabels, syncVenuePlaceLabels, venuePlaces, type VenuePlace } from '../lib/venuePlaces'
import { onOwnTap } from '../lib/ownTaps'
import { STATION_LAYERS, STATION_SRC, STATION_TAP_LAYERS, installStation, setUnderground } from '../lib/stationLayers'
import { isPlan, onLevel, openingLevel, planOf } from '../lib/venuePlan'
import { withWorld, worldPlan, worldVenues, type WorldVenue } from '../lib/worldVenues'
import { airportFromStructureName, browseName, loadVenues, storedVenues, venueKeeping, type Venue } from '../lib/venues'
import { createPortal } from 'react-dom'
import { IndoorDirectory } from './IndoorDirectory'
import { IndoorFloorPicker, type FloorChoice } from './IndoorFloorPicker'
import { MapCompass } from './MapCompass'

interface Props {
  map: MapboxMap | null
  /** Where the compass and floor button go: under the map's other controls. */
  rail: HTMLElement | null
  /** Tower's indoor_maps switch: when off, nothing new is drawn or fetched. */
  enabled: boolean
  dark: boolean
  /** How much of the map's left side an open panel covers. */
  inset?: number
  /** Left edge for the directory, clear of the side panel and the Layers tile. */
  left: number
  /** Tower's place_labels switch: name a plan-less venue's places on the map. */
  placeLabels?: boolean
  /** The base map is satellite: streets carry no place names of ours. */
  satellite?: boolean
  /** Which place, search or route is open: the directory's marker gives way when it changes. */
  opened?: string | null
  /** Opens the place card, for the directory's marker. */
  onOpenPlace?: (place: Place) => void
}

const FOOD = new Set(['🍽️', '☕', '🍔', '🍸', '🥤'])

/**
 * A named OpenStreetMap place's directory group. Amenities (restrooms, ATMs, information) are
 * services; a named room with no amenity tag is a ride or show at a park and "other" at an
 * airport, never a restroom.
 */
export function osmCategory(p: { kind?: unknown; icon?: unknown }, airport: boolean): DirectoryCategory {
  if (p.kind === 'platform' || p.kind === 'entrance') return 'travel'
  if (p.kind === 'gate') return 'gates'
  if (p.kind === 'shop') return 'shops'
  if (FOOD.has(p.icon as string)) return 'food'
  if (p.kind === 'amenity') return 'services'
  return airport ? 'other' : 'attractions'
}

const UNMAPPED = 'Floor not mapped'

/** How often the floor button and venue follow a camera that is still moving. */
const LIVE_MS = 300

/** A source, or nothing when it isn't there or the map is being torn down (React's development
 *  double mount hands the first, removed map to these effects once). */
function sourceIn<T>(map: MapboxMap, id: string): T | undefined {
  try { return map.getSource(id) as T | undefined } catch { return undefined }
}

type Center = { latitude: number; longitude: number }
/** The middle of the map you can see, which an open panel moves off the map's own. */
function middleOf(map: MapboxMap, inset: number): Center {
  if (!inset) { const c = map.getCenter(); return { latitude: c.lat, longitude: c.lng } }
  const { clientWidth: w, clientHeight: h } = map.getContainer()
  const c = map.unproject([(w + inset) / 2, h / 2])
  return { latitude: c.lat, longitude: c.lng }
}

/** The terminal a Mapbox building is, as the directory names it: by the building's own name
 *  ("JFK Terminal 4"), else by where its centre is. */
function terminalOf(s: IndoorStructure, data: AirportData | null): string | null {
  if (!data) return null
  const named = terminalDesignation(s.name)
  const terminals = [...new Set(data.outlines.map((o) => o.terminal))]
  // "Terminal 1" before "New Terminal 1".
  const match = named && terminals.filter((t) => terminalDesignation(t) === named).sort((a, b) => a.length - b.length)[0]
  return match || ownerOf(s, data.outlines)
}

/** The plan's own labels in the loaded tiles, as directory rows can use them. */
function planLabels(map: MapboxMap, floors: IndoorFloor[]): PlanLabel[] {
  const byId = new Map(floors.map((f) => [f.id, f]))
  const out: PlanLabel[] = []
  for (const f of map.querySourceFeatures(INDOOR_SOURCE, { sourceLayer: 'indoor_label' })) {
    const p = f.properties ?? {}
    if (f.geometry.type !== 'Point' || !isDirectoryPlace(p)) continue
    const floor = byId.get(String(p.floor_id))
    const [longitude, latitude] = f.geometry.coordinates as [number, number]
    out.push({ name: placeLabel(p), category: directoryCategory(p), latitude, longitude, floorId: typeof p.floor_id === 'string' && p.floor_id ? p.floor_id : undefined, floorName: floor && floorName(floor), facility: isFacility(p) })
  }
  return out
}

/** A building's walls in the loaded tiles, cut at tile edges. */
interface Walls { id: string; ring: [number, number][]; west: number; south: number; east: number; north: number }
function wallsIn(map: MapboxMap): Walls[] {
  const out: Walls[] = []
  for (const f of map.querySourceFeatures(INDOOR_SOURCE, { sourceLayer: 'indoor_structure' })) {
    const id = f.properties?.id
    const parts = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : []
    if (typeof id !== 'string') continue
    for (const [outer] of parts) {
      const ring = outer as [number, number][]
      const xs = ring.map((c) => c[0]), ys = ring.map((c) => c[1])
      out.push({ id, ring, west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) })
    }
  }
  return out
}
/** What to draw of the floors only some of their buildings are on, from the loaded tiles. */
function floorShapes(map: MapboxMap, view: FloorView, walls: Walls[]): FloorShapes {
  if (!view.parts.length) return ALL_SHAPES
  return shapesOf(view.parts, ['indoor_floorplan', 'indoor_label'].flatMap((sourceLayer) => map.querySourceFeatures(INDOOR_SOURCE, { sourceLayer })), walls)
}
const wallsKey = (walls: Walls[]) => walls.map((w) => `${w.id},${w.ring.length},${w.west},${w.south}`).sort().join()
/** Whether any building is on screen: a plan loads with the tiles for a mile around, and the streets
 *  next to an airport keep their own names and buildings. */
function anyInView(map: MapboxMap, walls: Walls[]): boolean {
  const b = map.getBounds()
  if (!b) return false
  const { clientWidth: w, clientHeight: h } = map.getContainer()
  // The screen's own corners: turned or tilted, the box around it takes in far more than it shows.
  const screen = ([[0, 0], [w, 0], [w, h], [0, h]] as [number, number][]).map((p) => map.unproject(p).toArray() as [number, number])
  return walls.some((x) => x.west < b.getEast() && x.east > b.getWest() && x.south < b.getNorth() && x.north > b.getSouth() && ringsMeet(x.ring, screen))
}

/** The picked row, marked where the camera lands: its name over a pin, so a place with no mapped
 *  floor (and so no label on the plan) is still found. */
function pickMarker(item: DirectoryItem, onClick: () => void): HTMLElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'indoor-pick'
  el.setAttribute('aria-label', `${item.name}, show details`)
  const plate = document.createElement('span')
  plate.textContent = item.name
  const pin = document.createElement('i')
  pin.style.background = DIRECTORY_COLOR[item.category]
  el.append(plate, pin)
  el.addEventListener('click', (e) => { e.stopPropagation(); onClick() })
  return el
}

/**
 * Indoor maps, matching the iPhone app: Mapbox's floor plans inside airports, the published
 * OpenStreetMap plans inside stations and malls, a floor button for the building under the
 * camera, and a Browse button that opens the venue's directory.
 */
export function IndoorLayer({ map, rail, enabled, dark, left, placeLabels = true, satellite = false, inset = 0, opened = null, onOpenPlace }: Props) {
  const [features, setFeatures] = useState<GeoJSON.Feature[]>([])
  /** The floor picked, in the venue it was picked in. */
  const [level, setLevel] = useState<{ venue: string; at: number } | null>(null)
  const [venues, setVenues] = useState<Venue[]>(storedVenues)
  const [venue, setVenue] = useState<Venue | null>(null)
  /** Zoomed in far enough for indoor tiles to exist, and far enough for the plan to be seen. */
  const [near, setNear] = useState(false)
  const [planOn, setPlanOn] = useState(false)
  /** A building with a plan is on screen. */
  const [inView, setInView] = useState(false)
  const [view, setView] = useState<FloorView>(NO_FLOORS)
  const [hasFloors, setHasFloors] = useState(false)
  /** The buildings with a plan in the tiles around, for their "Look Inside". */
  const [structures, setStructures] = useState<IndoorStructure[]>([])
  /** The walls of those buildings: the ground their plans cover. */
  const [terminals, setTerminals] = useState<Walls[]>([])
  const [center, setCenter] = useState<Center | null>(null)
  const [open, setOpen] = useState(false)
  /** The row picked, by which pick; `there` when its marker only moved to the plan's spot for it,
   *  with no flight. */
  const [picked, setPicked] = useState<(DirectoryItem & { pick: number; there?: boolean }) | null>(null)
  const picks = useRef(0)
  /** The place whose card the marker opened, as `opened` names it. */
  const ownCard = useRef<string | null>(null)

  const model = useRef<AirportFloors>(null!)
  model.current ??= new AirportFloors()
  const layers = useRef<AirportLayers | null>(null)
  const walls = useRef<Walls[]>([])
  /** The row last picked, while the plan's label for it may still load. */
  const sought = useRef<DirectoryItem | null>(null)
  /** That row as the directory has it now, with the labels in these tiles. */
  const rowNow = useRef<(row: DirectoryItem, floors: IndoorFloor[]) => DirectoryItem | undefined>(() => undefined)
  /** Gives up on the row picked: no floor or spot found for it later may move anything. */
  const giveUp = useCallback(() => { model.current.cancel(); sought.current = null }, [])
  const venueNow = useRef(venue)
  venueNow.current = venue
  const live = useRef({ enabled, dark, venues, inset })
  live.current = { enabled, dark, venues, inset }

  useEffect(() => {
    if (!enabled) return
    let active = true
    const refresh = () => { if (document.visibilityState === 'visible') void Promise.all([loadVenues(), worldVenues()]).then(([rows, world]) => { if (active) setVenues(withWorld(rows, world)) }) }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => { active = false; document.removeEventListener('visibilitychange', refresh) }
  }, [enabled])

  // ---------- the camera: venue, building and floor button follow it while it moves
  useEffect(() => {
    if (!map) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const follow = () => {
      clearTimeout(timer)
      timer = undefined
      const at = middleOf(map, live.current.inset), zoom = map.getZoom()
      setNear((was) => zoom >= (was ? INDOOR_TILE_MIN_ZOOM - 0.2 : INDOOR_TILE_MIN_ZOOM))
      setPlanOn((was) => planShown(zoom, was))
      setInView(anyInView(map, walls.current))
      setView(model.current.move(at))
      // The venue under the camera, or, zoomed in, the nearest one on screen: opening a place shifts
      // the camera to clear the side panel, which can leave a small venue off-centre.
      setVenue((was) => {
        const list = live.current.venues
        const here = venueKeeping(was, at, list)
        if (here || zoom < 15) return here
        const b = map.getBounds()
        return list.filter((v) => b?.contains([v.longitude, v.latitude])).reduce<Venue | null>((best, v) => (!best || metresBetween(at, v) < metresBetween(at, best) ? v : best), null)
      })
    }
    const onMove = () => { timer ??= setTimeout(follow, LIVE_MS) }
    const onEnd = () => {
      follow()
      const c = middleOf(map, live.current.inset)
      setCenter((cur) => (cur && cur.latitude === c.latitude && cur.longitude === c.longitude ? cur : c))
    }
    map.on('move', onMove)
    map.on('moveend', onEnd)
    onEnd()
    return () => {
      clearTimeout(timer)
      map.off('move', onMove)
      map.off('moveend', onEnd)
    }
  }, [map, venues, inset]) // a panel opening or folding away moves the middle of what you see

  // ---------- airports: the floors and buildings in the indoor tiles on screen
  useEffect(() => {
    if (!map) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let last = ''
    const take = (floors: IndoorFloor[], structures: IndoorStructure[]) => {
      const key = JSON.stringify([floors, structures])
      if (key === last) return
      last = key
      setHasFloors(floors.length > 0)
      setStructures(structures)
      setView(model.current.load(floors, structures))
    }
    const read = () => {
      clearTimeout(timer)
      timer = undefined
      if (!live.current.enabled || map.getZoom() < INDOOR_TILE_MIN_ZOOM - 0.2 || !sourceIn(map, INDOOR_SOURCE)) { walls.current = []; setInView(false); setTerminals((cur) => (cur.length ? [] : cur)); return take([], []) }
      // A tapped row waits up to 15 s for its building: let the clock run even when nothing loads.
      setView(model.current.move(middleOf(map, live.current.inset)))
      try {
        const names = new Map<string, string>()
        for (const f of map.querySourceFeatures(INDOOR_SOURCE, { sourceLayer: 'indoor_structure' })) {
          const p = f.properties
          if (p && typeof p.id === 'string' && typeof p.name === 'string' && p.name) names.set(p.id, p.name)
        }
        walls.current = wallsIn(map)
        setTerminals((cur) => (wallsKey(cur) === wallsKey(walls.current) ? cur : walls.current))
        setInView(anyInView(map, walls.current))
        const floors = uniqueById(map.querySourceFeatures(INDOOR_SOURCE, { sourceLayer: 'indoor_floor_metadata' }).map((f) => parseFloor(f.properties)).filter((f): f is IndoorFloor => !!f))
        const structures = uniqueById(map.querySourceFeatures(INDOOR_SOURCE, { sourceLayer: 'indoor_structure_metadata' }).map((f) => parseStructure(f.properties, names)).filter((s): s is IndoorStructure => !!s))
        const terminals = new Set(structures.filter((s) => !/parking/i.test(s.name)).map((s) => s.id))
        // A car park counts only when nothing else is near (structureNear), even from inside it.
        model.current.setOutlines((p) => walls.current.find((w) => terminals.has(w.id) && inRing(p, w.ring))?.id ?? null)
        take(floors.sort((a, b) => a.id.localeCompare(b.id)), structures.sort((a, b) => a.id.localeCompare(b.id)))
        // The same floors can have more shapes with every tile.
        if (model.current.view.parts.length) layers.current?.show(model.current.view.visible, model.current.allFloors, floorShapes(map, model.current.view, walls.current))
        const row = sought.current
        // Asked where the row is on screen with its tiles whole, so which tile came first can't
        // decide between two labels of its name.
        if (row && model.current.wanted && map.isSourceLoaded(INDOOR_SOURCE) && map.getBounds()?.contains([row.longitude, row.latitude])) {
          const now = rowNow.current(row, model.current.allFloors)
          setView(model.current.found(now?.floorId ? { floorId: now.floorId, latitude: now.latitude, longitude: now.longitude } : null))
        }
        // Once the flight has landed, the marker moves to where the plan draws the place, and the
        // camera with it if it's still where the pick left it.
        const at = model.current.settled?.at
        if (row && at && !map.isMoving()) {
          sought.current = null
          setPicked((cur) => (cur?.key === row.key ? { ...cur, ...at, there: true } : cur))
          if (metresBetween(middleOf(map, live.current.inset), row) < 5) map.easeTo({ center: [at.longitude, at.latitude], offset: [live.current.inset / 2, 0], duration: 300 })
        }
      } catch { /* style mid-reload; the next event reads again */ }
    }
    // Tiles arrive one by one. Mid-load a terminal's tile can be missing for a moment, so once
    // floors are showing they are only read again when the tiles are whole: otherwise the button
    // and the plan would blink on every zoom level crossed.
    const onData = (e: { sourceId?: string }) => {
      if (e.sourceId !== INDOOR_SOURCE || timer) return
      timer = setTimeout(() => { timer = undefined; if (!model.current.allFloors.length || map.isSourceLoaded(INDOOR_SOURCE)) read() }, 120)
    }
    map.on('idle', read)
    map.on('sourcedata', onData)
    read()
    return () => {
      clearTimeout(timer)
      map.off('idle', read)
      map.off('sourcedata', onData)
    }
  }, [map, enabled])
  const airportShowing = enabled && hasFloors

  // ---------- stations and malls: published OpenStreetMap cells for the viewport
  const atAirport = venue?.kind === 'airport'
  const worldId = (venue as WorldVenue | null)?.id
  useEffect(() => {
    if (!map) return
    let gen = 0
    const refresh = async () => {
      const my = ++gen
      // Airports draw Mapbox's plans; the OpenStreetMap plan stays off them, as on iPhone.
      if (!live.current.enabled || atAirport || map.getZoom() < INDOOR_MIN_ZOOM) {
        setFeatures((cur) => (cur.length ? [] : cur))
        return
      }
      const b = map.getBounds()!
      const cells = cellsIn({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() })
      const own = venueNow.current
      const [snapshot, loaded] = await Promise.all([worldPlan(own), Promise.all(cells.map(loadCell))])
      if (my !== gen) return
      const next = mergeCells([snapshot, ...loaded])
      setFeatures((cur) => (cur.length || next.length ? next : cur))
    }
    map.on('moveend', refresh)
    refresh()
    return () => {
      ++gen
      map.off('moveend', refresh)
    }
  }, [map, enabled, atAirport, worldId])
  const plan = useMemo(() => planOf(airportShowing || atAirport ? [] : features, venue, venues), [airportShowing, atAirport, features, venue, venues])
  const { features: osmFeatures, levels, nameOf: signOf } = plan
  const place0 = venue?.shortName ?? ''
  const opening = useMemo(() => openingLevel(plan, venue?.kind), [plan, venue?.kind])
  const active = level?.venue === place0 && levels.includes(level.at) ? level.at : opening
  const drawn = useMemo(() => onLevel(plan, active), [plan, active])
  // A floor someone chose is drawn whole, however little is mapped on it: Grand Central's dining level
  // is a dozen shapes, and the building over it would hide them.
  const pressed = level?.venue === place0 && levels.includes(level.at)
  const stationPlan = useMemo(() => isPlan(drawn) || (pressed && isPlan(onLevel(plan, opening))), [drawn, pressed, plan, opening])

  // ---------- layers
  useEffect(() => {
    if (!map) return
    const setup = () => {
      if (!live.current.enabled) return
      // Throws on a map that has been removed, before addImage could give it a new, empty style.
      map.getSource(STATION_SRC)
      layers.current ??= new AirportLayers(map)
      layers.current.install(live.current.dark, model.current.view.visible, true, floorShapes(map, model.current.view, walls.current))
      installStation(map, live.current.dark)
    }
    const safe = () => { try { setup() } catch { /* style still loading; style.load runs it again */ } }
    safe()
    // Switching base map reloads the style and drops custom layers; put them back.
    map.on('style.load', safe)
    return () => {
      map.off('style.load', safe)
      layers.current?.dispose()
    }
  }, [map, enabled, dark])

  // Chosen floors and the Tower switch.
  useEffect(() => {
    if (!map) return
    try {
      layers.current?.show(view.visible, model.current.allFloors, floorShapes(map, view, walls.current))
      layers.current?.setVisible(enabled)
      for (const id of STATION_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', enabled ? 'visible' : 'none')
    } catch { /* style reloading; setup applies the current floors */ }
  }, [map, view.visible, view.parts, enabled])

  // Over the plan, the map's 3D buildings would hide it, and its own place names (every floor's at
  // once) would double the plan's. Both give way while it shows.
  const planVisible = planOn && (airportShowing ? inView : enabled && stationPlan)
  // Apple's navy ground is an airport's; a station stands among its streets.
  useEffect(() => { try { layers.current?.setApron(planVisible && airportShowing) } catch { /* style reloading; install keeps it */ } }, [map, planVisible, airportShowing])
  const below = planVisible && !airportShowing && active < 0
  useEffect(() => { try { if (map) setUnderground(map, below, dark) } catch { /* style reloading; installStation keeps it */ } }, [map, below, dark])
  useEffect(() => {
    if (!map) return
    const apply = () => { try { syncLookInside(map, structures, enabled, dark) } catch { /* style loading; style.load runs it again */ } }
    apply()
    map.on('style.load', apply)
    return () => { map.off('style.load', apply) }
  }, [map, structures, enabled, dark])
  useEffect(() => {
    if (!map) return
    const names = (on: boolean) => { try { syncStreetPlaceLabels(map, on && placeLabels && !satellite, dark) } catch { /* style mid-reload; MapView puts them back, then this runs again */ } }
    const apply = () => { setPlanOver(map, planVisible, dark); names(!planVisible) }
    apply()
    map.on('style.load', apply)
    return () => { map.off('style.load', apply); if (planVisible) { setPlanOver(map, false); names(true) } }
  }, [map, planVisible, placeLabels, satellite, dark])

  // Street names and house numbers go from the ground the plan covers, and only there.
  const ground = useMemo(() => (!planVisible ? null : airportShowing ? groundOf(terminals.map((w) => w.ring)) : groundOfPlan(drawn)), [planVisible, airportShowing, terminals, drawn])
  useEffect(() => {
    if (!map) return
    const apply = () => { try { syncPlanStreets(map, ground, { over: airportShowing ? STRUCTURE : 'indoor-fill', dark, satellite }) } catch { /* style loading; style.load runs it again */ } }
    apply()
    map.on('style.load', apply)
    return () => { map.off('style.load', apply) }
  }, [map, ground, airportShowing, dark, satellite])

  // Push the OpenStreetMap features for the active floor (footprints always shown).
  useEffect(() => {
    if (!map) return
    const push = () => {
      const src = sourceIn<GeoJSONSource>(map, STATION_SRC)
      if (!src) return
      src.setData({
        type: 'FeatureCollection',
        features: drawn,
      })
    }
    push()
    map.on('style.load', push)
    return () => {
      map.off('style.load', push)
    }
  }, [map, drawn])

  // ---------- Browse
  const airportVenue = airportShowing ? (atAirport ? venue : view.structure ? airportFromStructureName(view.structure.name, view.structure) : null) ?? venue : atAirport && near ? venue : null
  // JFK, LaGuardia and Newark: the whole airport from one file, whatever tiles are on screen.
  const code = enabled && airportVenue && DIRECTORY_AIRPORTS.has(airportVenue.shortName) ? airportVenue.shortName : null
  const [airport, setAirport] = useState<AirportData | null>(null)
  /** The airport whose file didn't load. */
  const [failed, setFailed] = useState<string | null>(null)
  const airportFailed = !!code && failed === code
  const data = airport && airport.airport === code ? airport : null
  useEffect(() => {
    if (!code || data) return
    let current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = () => void loadAirport(code).then((d) => {
      if (!current) return
      setFailed(d ? null : code)
      if (d) setAirport(d)
      else timer = setTimeout(ask, 31_000) // loadAirport waits 30 s after a failure
    })
    ask()
    return () => { current = false; clearTimeout(timer) }
  }, [code, data])
  const directoryComing = !!code && !data && !airportFailed

  const osmHasPlaces = osmFeatures.some((f) => f.properties?.point && f.properties?.name)
  // A venue with no floor plan (theme park, district, unmapped mall or airport): its places come
  // from the map's own tiles, as iOS takes them from its place search.
  const placeVenue = enabled && venue && !airportShowing && !osmHasPlaces ? venue : null
  const tileVenue = code && !airportFailed ? null : placeVenue
  const [tilePlaces, setTilePlaces] = useState<VenuePlace[]>([])
  useEffect(() => {
    if (!map || !tileVenue) { setTilePlaces((cur) => (cur.length ? [] : cur)); return }
    const read = () => {
      const source = ensureStreetsProbe(map)
      if (!source) return
      try {
        const next = venuePlaces(map.querySourceFeatures(source, { sourceLayer: 'poi_label' }), tileVenue)
        setTilePlaces((cur) => (samePlaces(cur, next) ? cur : next))
      } catch { /* style mid-reload */ }
    }
    read()
    map.on('idle', read)
    return () => { map.off('idle', read) }
  }, [map, tileVenue?.shortName]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!map) return
    const apply = () => { try { syncVenuePlaceLabels(map, placeLabels && placeVenue ? placeVenue : null, dark) } catch { /* style mid-reload */ } }
    apply()
    map.on('style.load', apply)
    return () => { map.off('style.load', apply) }
  }, [map, placeLabels, placeVenue?.shortName, dark]) // eslint-disable-line react-hooks/exhaustive-deps

  const structureName = view.structure?.name ?? ''
  const browse = airportShowing || data || directoryComing
    ? { title: airportVenue?.name ?? (structureName || 'Airport'), short: airportVenue?.shortName ?? (structureName ? browseName(structureName) : 'airport') }
    : venue && (osmHasPlaces || (tileVenue && tilePlaces.length > 0))
      ? { title: venue.name, short: venue.shortName }
      : null
  const place = browse?.short ?? null
  // Leaving the venue closes its directory.
  useEffect(() => { setOpen(false) }, [place])

  // The plan's labels, gathered while the directory is open and kept for this airport.
  const isAirport = airportShowing || !!data || directoryComing
  const [labels, setLabels] = useState<{ place: string; rows: PlanLabel[] }>({ place: '', rows: [] })
  useEffect(() => {
    if (!map || !open || !isAirport || !place) return
    const read = () => {
      if (!sourceIn(map, INDOOR_SOURCE)) return
      try {
        const fresh = planLabels(map, model.current.allFloors)
        setLabels((cur) => {
          const known = cur.place === place ? cur.rows : []
          const rows = addPlanLabels(known, fresh)
          return cur.place === place && rows === known ? cur : { place, rows }
        })
      } catch { /* style mid-reload */ }
    }
    read()
    map.on('idle', read)
    return () => { map.off('idle', read) }
  }, [map, open, isAirport, place, hasFloors])

  rowNow.current = (row, floors) => map ? airportRows(data, addPlanLabels(labels.place === place ? labels.rows : [], planLabels(map, floors))).find((r) => r.key === row.key) : undefined

  const items = useMemo<DirectoryItem[]>(() => {
    if (!open) return []
    if (isAirport) return airportRows(data, labels.place === place ? labels.rows : [])
    if (!osmHasPlaces) return tilePlaces.map((p) => ({ key: p.key, name: p.name, category: p.category, floorLabel: '', latitude: p.latitude, longitude: p.longitude }))
    const seen = new Set<string>()
    const out: DirectoryItem[] = []
    for (const f of osmFeatures) {
      const p = f.properties ?? {}
      if (!p.point || !p.name || f.geometry.type !== 'Point') continue
      const lv = (p.levels as number[]) ?? []
      const key = `${p.name}|${lv.join(',')}`
      if (seen.has(key)) continue
      seen.add(key)
      const [lng, lat] = f.geometry.coordinates as [number, number]
      out.push({ key, name: String(p.name), category: osmCategory(p, false), floorLabel: lv.length ? 'Floor ' + lv.map(signOf).join(', ') : UNMAPPED, latitude: lat, longitude: lng, level: lv.find((l) => levels.includes(l)) })
    }
    return out
  }, [open, isAirport, data, labels, place, osmHasPlaces, tilePlaces, osmFeatures, levels, signOf])

  const currentTerminal = useMemo(() => {
    if (!data) return null
    return (view.structure && terminalOf(view.structure, data)) ?? (center && ownerOf(center, data.outlines, 400))
  }, [data, view.structure, center])

  const where = useCallback((terminal: string | null | undefined, floorLabel: string) =>
    [[airportVenue?.shortName, terminal].filter(Boolean).join(' '), floorLabel].filter(Boolean).join(', '), [airportVenue?.shortName])
  const pick = useCallback((item: DirectoryItem) => {
    if (!map) return
    if (item.level !== undefined) setLevel({ venue: place0, at: item.level })
    // The list already has the plan's floor and spot for most rows; the rest are looked for on arrival.
    const labelled = isAirport && !item.floorId && canHaveLabel(item.category)
    sought.current = labelled ? item : null
    setView(model.current.focus({
      latitude: item.latitude, longitude: item.longitude, floorId: item.floorId, floors: item.floors, signs: item.signs, labelled,
      belongs: (s) => (item.terminal ? terminalOf(s, data) === item.terminal : metresBetween(s, item) <= 700),
    }))
    setOpen(false)
    setPicked({ ...item, pick: ++picks.current })
    const far = metresBetween(middleOf(map, live.current.inset), item) > 500
    // Across the airport the camera rises and lands; next door it glides.
    map[far ? 'flyTo' : 'easeTo']({ center: [item.longitude, item.latitude], zoom: Math.max(map.getZoom(), item.category === 'parking' ? 17 : 18), offset: [live.current.inset / 2, 0], duration: far ? 1200 : 600 })
  }, [map, data, isAirport, place0])

  // ---------- the picked row's marker
  const floorNow = useRef('')
  floorNow.current = levels.length ? `Floor ${signOf(active)}` : ''
  const openPlace = useRef(onOpenPlace)
  openPlace.current = onOpenPlace
  const whereNow = useRef(where)
  whereNow.current = where
  useEffect(() => {
    if (!map || !picked) return
    const item = picked
    // Only this pick: with reduced motion the next one's camera move arrives before its marker does.
    const clear = () => setPicked((cur) => (cur === picked ? null : cur))
    const el = pickMarker(item, () => {
      clear()
      ownCard.current = `${item.latitude},${item.longitude}`
      const title = item.category === 'gates' && !/^gate /i.test(item.name) ? `Gate ${item.name}` : item.name
      // The floor the plan turned out to have it on, over the directory's own number for it.
      const floor = model.current.allFloors.find((f) => f.id === model.current.settled?.floorId)
      openPlace.current?.({ title, subtitle: whereNow.current(item.terminal, floor ? levelText(floorName(floor)) : item.floorLabel === UNMAPPED ? '' : item.floorLabel), latitude: item.latitude, longitude: item.longitude, indoor: true,
        // Where the row doesn't say, its name still can: a station's "Restroom".
        facility: item.facility ?? (isFacilityRow(item) || undefined) })
    })
    const marker = new mapboxgl.Marker({ element: el, anchor: 'bottom' }).setLngLat([item.longitude, item.latitude]).addTo(map)
    el.setAttribute('role', 'button') // Mapbox's marker calls every element an image
    let state: 'coming' | 'there' = item.there ? 'there' : 'coming'
    const follow = (moving: boolean) => {
      const next = markerState(state, metresBetween(middleOf(map, live.current.inset), item), map.getZoom(), moving)
      if (next === 'gone') {
        clear()
        if (picks.current === item.pick) giveUp()
      }
      else state = next
    }
    const onMove = () => follow(true)
    // The flight's end, or its interruption: not there by now, it isn't coming.
    const onEnd = () => follow(false)
    map.on('move', onMove)
    map.on('moveend', onEnd)
    // With reduced motion the camera is there already.
    follow(map.isMoving())
    return () => { map.off('move', onMove); map.off('moveend', onEnd); marker.remove() }
  }, [map, picked, giveUp])
  // Opening anything else gives the pick up. Its own card doesn't: the floor the card is about may
  // still be on its way.
  useEffect(() => {
    if (!opened && enabled) return
    if (!enabled || opened !== ownCard.current) giveUp()
    ownCard.current = null
    setPicked(null)
  }, [opened, enabled, giveUp])

  // What a tapped place on the plan says about where it is.
  useEffect(() => {
    if (!map || !airportShowing) return
    describeIndoorPlaces(map, (p, at) => {
      const floor = model.current.allFloors.find((f) => f.id === p.floor_id)
      const structure = floor && model.current.allStructures.find((s) => floor.structureIds.includes(s.id))
      const terminal = (data && ownerOf(at, data.outlines)) || (structure && terminalOf(structure, data)) || (structure?.name ? browseName(structure.name) : null)
      return where(terminal, floor ? levelText(floorName(floor)) : '')
    })
    return () => describeIndoorPlaces(map, null)
  }, [map, airportShowing, data, where])

  // The same for a station's or mall's plan.
  useEffect(() => {
    if (!map || !enabled) return
    const offs = STATION_TAP_LAYERS.map((id) => onOwnTap(map, id, ([f]) => {
      const p = f.properties ?? {}
      const title = String(p.name || (p.badge === 'restroom' ? 'Restroom' : p.badge === 'elevator' ? 'Elevator' : p.kind === 'entrance' ? 'Entrance' : ''))
      if (!title || f.geometry.type !== 'Point' || !openPlace.current) return false
      const [longitude, latitude] = f.geometry.coordinates
      const own = venueNow.current?.shortName
      openPlace.current({ title: p.kind === 'gate' ? `Gate ${title}` : title, subtitle: [own, floorNow.current].filter(Boolean).join(', '), latitude, longitude, indoor: true, facility: p.kind === 'gate' || ['platform', 'entrance'].includes(p.kind) || ['restroom', 'elevator', 'parking'].includes(p.badge) || undefined })
      return true
    }))
    return () => offs.forEach((off) => off())
  }, [map, enabled])

  // ---------- floor button: the airport building under the camera, or the OSM levels
  const choices = useMemo<FloorChoice[]>(() => airportShowing
    ? view.floors.map((f) => ({ id: f.id, label: floorName(f), purpose: f.description.trim() || undefined }))
    : [...levels].reverse().map((l) => ({ id: String(l), label: signOf(l) })), [airportShowing, view.floors, levels, signOf])
  const chosen = airportShowing ? view.floors.find((f) => view.shown && floorName(f) === floorName(view.shown))?.id : String(active)
  const showPicker = choices.length >= 2 && (airportShowing ? planVisible && !!view.structure : true)
  const pickFloor = useCallback((id: string) => {
    const { settled } = model.current
    sought.current = null
    if (airportShowing) setView(model.current.pick(id))
    else setLevel({ venue: place0, at: Number(id) })
    // A picked place's marker doesn't stand on another floor.
    const floors = model.current.allFloors
    setPicked((cur) => (cur && !(airportShowing ? mayBeOn(settled ? { floorId: settled.floorId } : cur, id, floors) : (cur.level ?? Number(id)) === Number(id)) ? null : cur))
  }, [airportShowing, place0])
  const close = useCallback(() => {
    setOpen(false)
    // Back to the button that opened it, for the keyboard.
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.indoor-browse')?.focus({ preventScroll: true }))
  }, [])

  if (!enabled) return rail && createPortal(<MapCompass map={map} pinned={false} />, rail)
  const { shown } = view
  const line = planVisible && structureName && shown
    ? [currentTerminal ?? browseName(structureName), levelText(floorName(shown)), shown.description.trim()].filter(Boolean).join(' · ') : undefined
  const osmDate = data ? new Date(data.osmBase).toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' }) : ''
  const footer = isAirport
    ? [data && `Places © OpenStreetMap contributors (ODbL), as mapped ${osmDate}.`, airportShowing && 'Floor plans © Mapbox.'].filter(Boolean).join(' ')
    : osmHasPlaces ? 'Floor plans © OpenStreetMap contributors.' : 'Places © Mapbox © OpenStreetMap contributors.'
  return (
    <>
      {rail && createPortal(<>
        <MapCompass map={map} pinned={showPicker} />
        {showPicker && <IndoorFloorPicker floors={choices} selected={chosen} building={(airportShowing ? structureName : venue?.name) || 'this building'} buildingId={(airportShowing ? view.structure?.id : venue?.shortName) ?? ''} onPick={pickFloor} />}
      </>, rail)}
      {browse && !open && (
        <button className="indoor-browse glass" style={{ left: `calc(50% + ${inset / 2}px)`, maxWidth: `calc(100% - ${inset}px - ${inset ? 224 : 160}px)` }} onClick={() => setOpen(true)}>
          Browse {browse.short}
        </button>
      )}
      {browse && open && (
        <IndoorDirectory title={browse.title} short={browse.short} line={line} items={items} currentTerminal={currentTerminal} footer={footer} loading={directoryComing} left={left} onPick={pick} onClose={close} />
      )}
    </>
  )
}
