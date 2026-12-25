// Which airport building is on screen, which of its floors shows, and what a tap in the directory
// does to both. Plain state, no map and no React, so it can be tested. Mirrors the iPhone app's
// MapboxIndoorViewModel and MapboxIndoorPhase.
import { floorLabels } from './airportSigns'
import { floorsOf, floorsShown, metresBetween, openingAtGates, pickOf, structureNear, type FloorPick, type IndoorFloor, type IndoorStructure, type PartFloor } from './mapboxIndoor'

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

/** The number a floor's button shows, or null when it shows something else: Newark's gates are on
 *  "M", between 2 and 3, and LaGuardia has a "3A". Their place in the order (2, 3) is another
 *  floor's number. A floor with no name shows its order. */
export function floorNumber(f: IndoorFloor): number | null {
  const name = f.name.trim()
  if (!name) return f.zIndex
  return Number.isFinite(Number(name)) ? Number(name) : null
}
/** What the floor's button says: the sign's name for it (airportSigns), else the tiles' own. */
export const floorName = (f: IndoorFloor) => f.label ?? (f.name.trim() || String(f.zIndex))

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
  /** What signs call a floor whose number isn't what they say: { "3.5": "3A" }. */
  signs?: Record<string, string>
  /** Whether a building is the one the row is in. */
  belongs: (s: IndoorStructure) => boolean
  /** The plan may have a label for the row, which says its floor better than the numbers do: most
   *  of LaGuardia's and Newark's gates have none, and JFK Terminal 4's upstairs gates are Level 1 in
   *  OpenStreetMap and floor 3 here. Asked for with `found` as tiles load. */
  labelled?: boolean
}

/** The plan's label for a row: its floor and where it is. */
export interface LabelMatch extends LatLon { floorId: string }

const ANCHOR_REACH_M = 120
const ARRIVAL_REACH_M = 50
const WAIT_MS = 15_000
/** The directory's marker goes once the camera has moved this far from it. */
const MARKER_REACH_M = 400

/** Whether a row can be on this floor: it is, or nobody knows its floor. */
export function mayBeOn(row: { floorId?: string; floors?: number[]; signs?: Record<string, string> }, floorId: string, floors: IndoorFloor[]): boolean {
  const number = (id: string) => { const f = floors.find((x) => x.id === id); return f && floorNumber(f) }
  const own = row.floorId ? [number(row.floorId)] : row.floors
  const n = number(floorId), shown = floors.find((x) => x.id === floorId)
  if (!row.floorId && shown && row.floors?.some((f) => row.signs?.[f] === floorName(shown))) return true
  return row.floorId === floorId || !own?.length || (n != null && own.includes(n))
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
  /** Those of them that only some of their buildings are on, and so are drawn only there. */
  parts: PartFloor[]
}
export const NO_FLOORS: FloorView = { structure: null, floors: [], shown: null, visible: [], parts: [] }

export class AirportFloors {
  private floors: IndoorFloor[] = []
  private structures: IndoorStructure[] = []
  private center: LatLon | null = null
  /** Floors picked, newest first: each building keeps the last one that reached it. */
  private picks: FloorPick[] = []
  /** Where each building's walls are, from the plan. */
  private inside: (p: LatLon) => string | null = () => null
  private structure: IndoorStructure | null = null
  /** A tapped row whose building hasn't loaded yet, or isn't settled until the camera is there. */
  private pending: (FloorTarget & { expires: number; arrived?: boolean; numbered?: boolean }) | null = null
  /** The floor the last tapped row turned out to be on and, from the plan's label, its spot there. */
  settled: { floorId: string; at?: LatLon } | null = null
  /** The tapped row's building holds the floor button while the camera is at the row, even when
   *  another building's centre is nearer: a gate at the end of a pier often is nearer the next
   *  terminal's. */
  private anchor: (LatLon & { structureId: string; arrived: boolean; expires: number }) | null = null
  view: FloorView = NO_FLOORS

  get allFloors(): IndoorFloor[] { return this.floors }
  get allStructures(): IndoorStructure[] { return this.structures }

  /** The tapped row, while the plan's label for it is still wanted. */
  get wanted(): FloorTarget | null { return this.pending?.labelled ? this.pending : null }

  /** The building whose walls a point is in, if any, over the one whose centre is nearest. */
  setOutlines(inside: (p: LatLon) => string | null) { this.inside = inside }

  /** New tiles. */
  load(floors: IndoorFloor[], structures: IndoorStructure[], now = Date.now()): FloorView {
    const labels = new Map(structures.map((s) => [s.id, floorLabels(s.name, [...new Set(floorsOf(s, floors).map((f) => f.name.trim()).filter(Boolean))])]))
    this.floors = openingAtGates(floors).map((f) => {
      const name = f.name.trim(), label = f.structureIds.map((id) => labels.get(id)?.get(name)).find((l) => l && l !== name)
      return label ? { ...f, label } : f
    })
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
    const floor = this.structure && floorsOf(this.structure, this.floors).find((f) => f.id === floorId)
    if (!floor) return this.view
    this.pending = null
    this.show(floor)
    return this.refresh(now)
  }

  /** A row tapped in the directory. One whose floor nobody knows leaves the floors as they are. */
  focus(target: FloorTarget, now = Date.now()): FloorView {
    this.anchor = null
    this.settled = null
    this.pending = target.floorId || target.floors?.length || target.labelled ? { ...target, expires: now + WAIT_MS } : null
    return this.refresh(now)
  }

  /** The tapped row was given up: its flight was stopped, or something else was opened. A floor
   *  still on its way for it must not switch the one you're looking at. */
  cancel() { this.pending = null }

  /** The plan's label for the tapped row, once its tiles have loaded. */
  found(label: LabelMatch | null, now = Date.now()): FloorView {
    const t = this.pending
    const floor = label && this.floors.find((f) => f.id === label.floorId)
    const building = floor && this.structures.find((s) => floor.structureIds.includes(s.id))
    if (t?.labelled && now < t.expires && floor && building) this.settle(t, floor, building, now, { latitude: label.latitude, longitude: label.longitude })
    return this.refresh(now)
  }

  private show(floor: IndoorFloor) {
    this.picks = [pickOf(floor), ...this.picks.filter((p) => p[0] !== floor.id)]
  }

  private settle(t: FloorTarget, floor: IndoorFloor, building: IndoorStructure, now: number, at?: LatLon) {
    this.show(floor)
    this.settled = { floorId: floor.id, at }
    this.pending = null
    const { latitude, longitude } = at ?? t
    this.anchor = { latitude, longitude, structureId: building.id, arrived: false, expires: now + WAIT_MS }
  }

  private refresh(now: number): FloorView {
    this.wait(now)
    const held = this.anchored(now)
    const under = this.center && this.inside(this.center)
    this.structure = held ?? this.structures.find((s) => s.id === under) ?? (this.center ? structureNear(this.center, this.structures) : null)
    const { structure } = this
    const { visible, byStructure, parts } = floorsShown(this.floors, this.picks)
    const seen = new Set<string>()
    const shownFirst = structure ? floorsOf(structure, this.floors).sort((a, b) => a.zIndex - b.zIndex || Number(visible.includes(b.id)) - Number(visible.includes(a.id))) : []
    const floors = shownFirst.filter((f) => !seen.has(floorName(f)) && seen.add(floorName(f)))
    const next: FloorView = { structure, floors, visible, parts, shown: shownFirst.find((f) => f.id === byStructure.get(structure!.id)) ?? null }
    // The same object while nothing changed, so a camera move doesn't redraw anything.
    if (!sameView(this.view, next)) this.view = next
    return this.view
  }

  /** Moves a tapped row's wait along: over once it's settled, too old, or you came and went. */
  private wait(now: number) {
    const t = this.pending
    if (!t) return
    const metres = this.center ? metresBetween(this.center, t) : Infinity
    if (metres <= ARRIVAL_REACH_M) t.arrived = true
    if (now >= t.expires || (t.arrived && metres > ANCHOR_REACH_M)) { this.pending = null; return }
    if (!t.numbered) this.choose(t, metres <= ANCHOR_REACH_M, now)
  }

  /** Picks the row's building and floor from what the row itself says. */
  private choose(t: NonNullable<typeof this.pending>, there: boolean, now: number) {
    const loaded = this.structures.filter((s) => floorsOf(s, this.floors).length)
    if (t.floorId) {
      const floor = this.floors.find((f) => f.id === t.floorId)
      // The floor can load before its building, which has to be known to hold the floor button.
      const own = floor && nearest(t, loaded.filter((s) => floor.structureIds.includes(s.id)))
      if (floor && own) this.settle(t, floor, own, now)
      return
    }
    const own = nearest(t, loaded.filter(t.belongs))
    // By number only: until the camera is there a nearer building of the same terminal may still
    // load, so only the building already showing is switched at once.
    if (!own || (!there && own.id !== this.structure?.id)) return
    const floor = t.floors?.flatMap((n) => floorsOf(own, this.floors).filter((f) => (t.signs?.[n] ? floorName(f) === t.signs[n] : floorNumber(f) === n)))[0]
    // Not among the floors loaded so far: more may come with the next tile. One Mapbox doesn't
    // have leaves the building as it is, rather than guessing, until the wait is over.
    if (!floor) return
    this.settle(t, floor, own, now)
    // The plan's own label, once it loads, still has the last word.
    if (t.labelled) { t.numbered = true; this.pending = t }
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

const floorsKey = (v: FloorView) => v.floors.map((f) => f.id + floorName(f) + f.description).join()
const partsKey = (v: FloorView) => v.parts.map((p) => `${p.id}:${p.on.join()}:${p.off.join()}`).join(';')
const sameView = (a: FloorView, b: FloorView) =>
  a.structure?.id === b.structure?.id && a.structure?.name === b.structure?.name && a.shown?.id === b.shown?.id &&
  a.visible.join() === b.visible.join() && partsKey(a) === partsKey(b) && floorsKey(a) === floorsKey(b)
