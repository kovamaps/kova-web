// "Look Inside": from further out than its floor plan, each terminal's name with a small blue cue
// under it, as in Apple Maps and the iPhone app (IndoorLookInsideLayer.swift). It fades out as the
// plan fades in; a tap flies in.
import type { GeoJSONSource, LayerSpecification, Map as MapboxMap } from 'mapbox-gl'
import { PLAN_FADE } from './airportFloors'
import type { IndoorStructure } from './mapboxIndoor'
import { browseName } from './venues'

const LAYER = 'kova-look-inside'
const BADGE = 'kova-look-inside-badge'
/** From where the terminals' tiles load to where the plan has taken over. */
export const LOOK_INSIDE = { start: 14, end: PLAN_FADE.end }
/** Where a tap lands: gates, checkpoints and shops named. */
export const LOOK_INSIDE_ZOOM = 17

/** One cue per building with a plan, car parks aside. */
export function lookInsideSpots(structures: IndoorStructure[]): GeoJSON.FeatureCollection<GeoJSON.Point, { name: string }> {
  const seen = new Set<string>()
  return {
    type: 'FeatureCollection',
    features: structures.flatMap((s) => {
      const name = browseName(s.name)
      if (!name || /parking/i.test(name) || seen.has(name)) return []
      seen.add(name)
      return [{ type: 'Feature' as const, properties: { name }, geometry: { type: 'Point' as const, coordinates: [s.longitude, s.latitude] } }]
    }),
  }
}

function addBadge(map: MapboxMap) {
  if (map.hasImage(BADGE)) return
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 66
  const c = canvas.getContext('2d')
  if (!c) return
  c.scale(3, 3)
  c.beginPath()
  c.roundRect(1, 1, 20, 20, 5)
  c.fillStyle = '#0a7aff'
  c.fill()
  c.lineWidth = 1
  c.strokeStyle = '#ffffff'
  c.stroke()
  c.translate(4, 4)
  c.scale(14 / 24, 14 / 24)
  c.fillStyle = '#ffffff'
  // Material Symbols "flight" (Apache 2.0).
  c.fill(new Path2D('M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z'))
  map.addImage(BADGE, c.getImageData(0, 0, 66, 66), { pixelRatio: 3 })
}

/** Draws the cues for these buildings, putting the layer (back) on a style that hasn't got it. */
export function syncLookInside(map: MapboxMap, structures: IndoorStructure[], on: boolean, dark: boolean) {
  const data = lookInsideSpots(on ? structures : [])
  const source = map.getSource(LAYER) as GeoJSONSource | undefined
  if (source) source.setData(data)
  else map.addSource(LAYER, { type: 'geojson', data })
  const ink = dark ? '#f5f5f5' : '#262626', blue = dark ? '#6ab0ff' : '#0068d6', halo = dark ? '#1a1c26' : '#ffffff'
  if (map.getLayer(LAYER)) {
    map.setPaintProperty(LAYER, 'text-color', ink)
    map.setPaintProperty(LAYER, 'text-halo-color', halo)
    map.setLayoutProperty(LAYER, 'text-field', label(blue))
    return
  }
  addBadge(map)
  const fade = ['interpolate', ['linear'], ['zoom'], LOOK_INSIDE.start, 0, LOOK_INSIDE.start + 0.3, 1, PLAN_FADE.start, 1, LOOK_INSIDE.end, 0]
  map.addLayer({
    id: LAYER, type: 'symbol', source: LAYER, minzoom: LOOK_INSIDE.start, maxzoom: LOOK_INSIDE.end, // in no slot: Standard's top one is under its station names, which would win
    layout: {
      'icon-image': BADGE, 'symbol-sort-key': ['case', ['in', 'Terminal', ['get', 'name']], 0, 1], 'text-field': label(blue), 'text-size': 13, 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 1.1, 'text-justify': 'auto', 'text-max-width': 12,
    },
    paint: { 'icon-opacity': fade, 'text-opacity': fade, 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 1.4, 'icon-emissive-strength': 1, 'text-emissive-strength': 1 },
  } as unknown as LayerSpecification)
}

const label = (blue: string) => ['format',
  ['get', 'name'], { 'text-font': ['literal', ['DIN Pro Bold', 'Arial Unicode MS Bold']] },
  '\nLook Inside', { 'font-scale': 0.85, 'text-font': ['literal', ['DIN Pro Medium', 'Arial Unicode MS Regular']], 'text-color': blue }] as never

/** The building whose cue is under a point. */
export function lookInsideAt(map: MapboxMap, box: [[number, number], [number, number]]): [number, number] | null {
  try {
    if (!map.getLayer(LAYER)) return null
    const hit = map.queryRenderedFeatures(box, { layers: [LAYER] })[0]
    return hit?.geometry.type === 'Point' ? (hit.geometry.coordinates as [number, number]) : null
  } catch { return null /* style mid-reload */ }
}
