export interface CameraPosition { longitude: number; latitude: number; zoom: number }
export const FIRST_VISIT: CameraPosition = { longitude: -73.9857, latitude: 40.7484, zoom: 12 }
export const CAMERA_KEY = 'kova.camera.v1'

export function parseCamera(value: string | null): CameraPosition | null {
  if (!value) return null
  try {
    const c = JSON.parse(value)
    if (!c || !Number.isFinite(c.longitude) || !Number.isFinite(c.latitude) || !Number.isFinite(c.zoom)) return null
    if (Math.abs(c.longitude) > 180 || Math.abs(c.latitude) > 85 || c.zoom < 0 || c.zoom > 22) return null
    return { longitude: c.longitude, latitude: c.latitude, zoom: c.zoom }
  } catch { return null }
}
export function initialCamera(): CameraPosition {
  try { return parseCamera(localStorage.getItem(CAMERA_KEY)) ?? FIRST_VISIT } catch { return FIRST_VISIT }
}
export function rememberCamera(camera: CameraPosition): void {
  // World copies may report longitude beyond ±180; normalize before saving.
  const longitude = ((camera.longitude + 180) % 360 + 360) % 360 - 180
  try { localStorage.setItem(CAMERA_KEY, JSON.stringify({ ...camera, longitude })) } catch { /* Storage is optional. */ }
}

/** The part of a `width` by `height` map a place can stand in while its card is open. */
export function clearOfCard(width: number, height: number, narrow: boolean, leftInset: number) {
  if (!narrow) return { left: leftInset + 40, right: width - 90, top: 80, bottom: height - 60 }
  // On phones the sheet covers the lower 58%, and the search box the top 58 px; the pin stands 44 px
  // over its place. Banners get room too, down to 160, unless the screen is too short for that.
  const bottom = height * 0.42 - 12
  return { left: 32, right: width - 32, top: Math.min(bottom, Math.max(104, Math.min(160, bottom - 40))), bottom }
}
