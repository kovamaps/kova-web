import type { Map as GLMap } from 'mapbox-gl'
import { describe, expect, it } from 'vitest'
import { PLAN_ROADS, configFor, setPlanOver, standardConfig } from './mapStyle'

/** A Standard map whose own road grey is "grey". */
function standard() {
  const config: Record<string, unknown> = { ...standardConfig(true), colorRoads: 'grey', colorRoadLabels: 'ink', roadsBrightness: 0.4, showPedestrianRoads: true }
  const map = {
    config, getStyle: () => ({ imports: [{}] }), getConfigProperty: (_: string, k: string) => config[k], setConfigProperty: (_: string, k: string, v: unknown) => { config[k] = v },
    getSchema: () => ({ colorRoads: { default: 'grey' }, colorRoadLabels: { default: 'ink' }, roadsBrightness: { default: 0.4 }, showPedestrianRoads: { default: true } }),
  }
  return { config, map: map as unknown as GLMap }
}

describe('the base map under a floor plan', () => {
  it('greys the roads at night, hides names and buildings, and puts everything back', () => {
    const { config, map } = standard()
    const before = { ...config }
    setPlanOver(map, true, true)
    expect(config).toMatchObject({ ...PLAN_ROADS, show3dObjects: false, showPointOfInterestLabels: false, showTransitLabels: false, showRoadLabels: false, showPlaceLabels: false })
    setPlanOver(map, false)
    expect(config).toEqual(before)
  })
  it('keeps the roads by day, and follows a switch to night', () => {
    const { config, map } = standard()
    setPlanOver(map, true, false)
    expect(config.colorMotorways).toBe(standardConfig(false).colorMotorways)
    setPlanOver(map, true, true)
    expect(config.colorMotorways).toBe('#545556')
    setPlanOver(map, true, false)
    expect(config).toMatchObject({ colorRoads: 'grey', roadsBrightness: 0.4, showPedestrianRoads: true, show3dObjects: false })
  })
  it('is remembered for the next style load, but not on satellite', () => {
    const { map } = standard()
    setPlanOver(map, true, true)
    // Street names and house numbers cross a plan on satellite as well.
    for (const satellite of [false, true]) expect(configFor(map, true, satellite)).toMatchObject({ showRoadLabels: false, showPlaceLabels: false })
    expect(configFor(map, true)).toMatchObject(PLAN_ROADS)
    expect(configFor(map, false).colorRoads).toBeUndefined()
    expect(configFor(map, true, true).colorRoads).toBeUndefined()
  })
})
