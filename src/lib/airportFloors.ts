// Which airport building is on screen, which of its floors shows, and what a tap in the directory
// does to both. Plain state, no map and no React, so it can be tested. Mirrors the iPhone app's
// MapboxIndoorViewModel and MapboxIndoorPhase.
import { floorsOf, metresBetween, structureNear, visibleFloorIds, type IndoorFloor, type IndoorStructure } from './mapboxIndoor'

interface LatLon { latitude: number; longitude: number }

/** The plan fades in over these zooms; the floor button follows it. */
export const PLAN_FADE = { start: 15.6, end: 16.4 }
/** The crossfade between two floors. */
export const FLOOR_FADE_MS = 220

/** Whether the plan is visibly drawn. It has to be a fifth of the way in to count and all but gone
 *  to stop counting, so the floor button never stands over an invisible plan, nor flickers at the
 *  edge of it. */
export function planShown(zoom: number, wasShown: boolean): boolean {
  const progress = (zoom - PLAN_FADE.start) / (PLAN_FADE.end - PLAN_FADE.start)
  return progress >= (wasShown ? 0.05 : 0.2)
}

/** The number a floor's button shows: its name when that's a number, otherwise its order. */
export function floorNumber(f: IndoorFloor): number {
  const name = f.name.trim()
  return name && Number.isFinite(Number(name)) ? Number(name) : f.zIndex
}
export const floorName = (f: IndoorFloor) => f.name.trim() || String(f.zIndex)

/** Whether going from one set of floors to another swaps a building's floor for another of its
 *  floors. Only that crossfades: a terminal arriving with its tiles, or leaving, doesn't. */
export function swapsFloor(from: string[], to: string[], floors: IndoorFloor[]): boolean {
  const structures = new Map(floors.map((f) => [f.id, f.structureIds]))
  const of = (ids: string[]) => new Set(ids.flatMap((id) => structures.get(id) ?? []))
  const left = of(from.filter((id) => !to.includes(id))), entered = of(to.filter((id) => !from.includes(id)))
  return [...left].some((s) => entered.has(s))
}

/** A directory row to show: where it is and its floor, as Mapbox's id when a plan label gave it,
 *  else as the numbers on the terminal's signs. */
export interface FloorTarget extends LatLon {
  floorId?: string
  floors?: number[]
  /** Whether a building is the one the row is in. */
  belongs: (s: IndoorStructure) => boolean
}

const ANCHOR_REACH_M = 120
const ARRIVAL_REACH_M = 50
const WAIT_MS = 15_000
/** The directory's marker goes once the camera has moved this far from it. */
const MARKER_REACH_M = 400

/** Whether a row can be on this floor: it is, or nobody knows its floor. */
export function mayBeOn(row: { floorId?: string; floors?: number[] }, floorId: string, floors: IndoorFloor[]): boolean {
  const number = (id: string) => { const f = floors.find((x) => x.id === id); return f && floorNumber(f) }
  const own = row.floorId ? [number(row.floorId)] : row.floors
  return row.floorId === floorId || !own?.length || own.includes(number(floorId) as number)
}

/** What to do with a picked row's marker, `metres` from the camera's centre: it's on its way, at the
 *  row, or to be taken away, because you left or stopped the flight short. */
export function markerState(was: 'coming' | 'there', metres: number, zoom: number, moving: boolean): 'coming' | 'there' | 'gone' {
  if (metres <= ARRIVAL_REACH_M && zoom > PLAN_FADE.end) return 'there'
  if (was === 'coming') return moving ? 'coming' : 'gone'
  return metres > MARKER_REACH_M || zoom < PLAN_FADE.start ? 'gone' : 'there'
}

export interface FloorView {
  structure: IndoorStructure | null
  /** The building's floors, lowest first, one per button. */
  floors: IndoorFloor[]
  shown: IndoorFloor | null
  /** Every floor drawn, neighbouring buildings' included. */
  visible: string[]
}
const EMPTY: FloorView = { structure: null, floors: [], shown: null, visible: [] }

export class AirportFloors {
  private floors: IndoorFloor[] = []
  private structures: IndoorStructure[] = []
  private center: LatLon | null = null
  /** Chosen floor per building, so panning to the next terminal and back keeps yours. */
  private selection = new Map<string, string>()
  private structure: IndoorStructure | null = null
  /** A tapped row whose building hasn't loaded yet, or isn't settled until the camera is there. */
  private pending: (FloorTarget & { expires: number }) | null = null
  /** The tapped row's building holds the floor button while the camera is at the row, even when
   *  another building's centre is nearer: a gate at the end of a pier often is nearer the next
   *  terminal's. */
  private anchor: (LatLon & { structureId: string; arrived: boolean; expires: number }) | null = null
  view: FloorView = EMPTY

  get allFloors(): IndoorFloor[] { return this.floors }
  get allStructures(): IndoorStructure[] { return this.structures }

  /** New tiles. */
  load(floors: IndoorFloor[], structures: IndoorStructure[], now = Date.now()): FloorView {
    this.floors = floors
    this.structures = structures
    return this.refresh(now)
  }

  /** The camera moved. */
  move(center: LatLon, now = Date.now()): FloorView {
    this.center = center
    return this.refresh(now)
  }

  /** A floor picked by hand, which also ends a tapped row's wait so it isn't switched back. */
  pick(floorId: string, now = Date.now()): FloorView {
    const structure = this.structure
    if (!structure || !floorsOf(structure, this.floors).some((f) => f.id === floorId)) return this.view
    this.pending = null
    this.selection.set(structure.id, floorId)
    return this.refresh(now)
  }

  /** A row tapped in the directory. A row with no known floor leaves the floors as they are. */
  focus(target: FloorTarget, now = Date.now()): FloorView {
    this.anchor = null
    this.pending = target.floorId || target.floors?.length ? { ...target, expires: now + WAIT_MS } : null
    return this.refresh(now)
  }

  private refresh(now: number): FloorView {
    if (this.pending && (now >= this.pending.expires || this.choose(this.pending, now))) this.pending = null
    this.structure = this.anchored(now) ?? (this.center ? structureNear(this.center, this.structures) : null)
    const { structure } = this
    const visible = visibleFloorIds(this.floors, structure ? this.selection.get(structure.id) : null)
    const seen = new Set<string>()
    const shownFirst = structure ? floorsOf(structure, this.floors).sort((a, b) => a.zIndex - b.zIndex || Number(visible.includes(b.id)) - Number(visible.includes(a.id))) : []
    const floors = shownFirst.filter((f) => !seen.has(floorName(f)) && seen.add(floorName(f)))
    const next: FloorView = { structure, floors, visible, shown: shownFirst.find((f) => visible.includes(f.id)) ?? null }
    // The same object while nothing changed, so a camera move doesn't redraw anything.
    if (!sameView(this.view, next)) this.view = next
    return this.view
  }

  /** Picks the row's building and floor; true once that's settled. */
  private choose(t: FloorTarget & { expires: number }, now: number): boolean {
    const loaded = this.structures.filter((s) => floorsOf(s, this.floors).length)
    let floor = t.floorId ? this.floors.find((f) => f.id === t.floorId) : undefined
    const own = nearest(t, loaded.filter((s) => (floor ? floor.structureIds.includes(s.id) : t.belongs(s))))
    if (t.floorId && !floor) return false
    if (!floor) {
      if (!own) return false
      // By number only: until the camera is there a nearer building of the same terminal may still
      // load, so only the building already showing is switched at once.
      const there = !!this.center && metresBetween(this.center, t) <= ANCHOR_REACH_M
      if (!there && own.id !== this.structure?.id) return false
      floor = t.floors?.flatMap((n) => floorsOf(own!, this.floors).filter((f) => floorNumber(f) === n))[0]
      // Not among the floors loaded so far: more may come with the next tile. One Mapbox doesn't
      // have leaves the building as it is, rather than guessing, until the wait is over.
      if (!floor) return false
    }
    // The floor can load before its building, which has to be known to hold the floor button.
    if (!own) return false
    for (const id of floor.structureIds) this.selection.set(id, floor.id)
    this.anchor = { latitude: t.latitude, longitude: t.longitude, structureId: own.id, arrived: false, expires: now + WAIT_MS }
    return true
  }

  /** The tapped row's building while the camera is at the row; let go once it has been there and
   *  left, or if it never arrives. */
  private anchored(now: number): IndoorStructure | null {
    const a = this.anchor
    if (!a || !this.center) return null
    const metres = metresBetween(this.center, a)
    if (metres <= ARRIVAL_REACH_M) a.arrived = true
    if (metres > ANCHOR_REACH_M || (!a.arrived && now >= a.expires)) {
      if (a.arrived || now >= a.expires) this.anchor = null
      return null
    }
    return this.structures.find((s) => s.id === a.structureId) ?? null
  }
}

function nearest(p: LatLon, structures: IndoorStructure[]): IndoorStructure | null {
  return structures.reduce<IndoorStructure | null>((best, s) => (!best || metresBetween(p, s) < metresBetween(p, best) ? s : best), null)
}

const sameView = (a: FloorView, b: FloorView) =>
  a.structure?.id === b.structure?.id && a.structure?.name === b.structure?.name && a.shown?.id === b.shown?.id &&
  a.visible.join() === b.visible.join() && a.floors.map((f) => f.id + f.name + f.description).join() === b.floors.map((f) => f.id + f.name + f.description).join()
