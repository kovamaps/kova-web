// Our own overlays that answer a tap themselves (camera pins, transit stations). The map asks here
// before treating a tap as one on the ground or on the base map's places.
import type { Map as MapboxMap } from 'mapbox-gl'

export type Box = [[number, number], [number, number]]
type Handler = (features: GeoJSON.Feature[]) => boolean
const handlers = new WeakMap<MapboxMap, Map<string, Handler>>()

/** `layer`'s features open something of their own. The last registered is asked first. */
export function onOwnTap(map: MapboxMap, layer: string, handle: Handler): () => void {
  const own = handlers.get(map) ?? new Map<string, Handler>()
  own.delete(layer)
  own.set(layer, handle)
  handlers.set(map, own)
  return () => { if (own.get(layer) === handle) own.delete(layer) }
}

const at = (map: MapboxMap, layer: string, box: Box): GeoJSON.Feature[] => {
  try { return map.getLayer(layer) ? (map.queryRenderedFeatures(box, { layers: [layer] }) as GeoJSON.Feature[]) : [] } catch { return [] /* style mid-reload */ }
}

/** Lets the overlay under a tap answer it; false when there is none. */
export function handleOwnTap(map: MapboxMap, box: Box): boolean {
  return [...(handlers.get(map) ?? [])].reverse().some(([layer, handle]) => { const hits = at(map, layer, box); return hits.length > 0 && handle(hits) })
}
export const ownTapAt = (map: MapboxMap, box: Box): boolean => [...(handlers.get(map)?.keys() ?? [])].some((layer) => at(map, layer, box).length > 0)
