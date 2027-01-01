import type { Page } from '@playwright/test'
import { PIXEL, expect, leaveLayers, openLayers, test } from './fixtures'

// A map takes software WebGL up to half a minute to draw, and each wait below allows for that: the test's own
// limit has to hold them all.
test.describe.configure({ mode: 'parallel', timeout: 120_000 })

// The camera, transit and venue layers on the real map. Their data is our own published files, except
// Mapbox's tiles, as in the other map tests.

type Hook = { jumpTo(o: object): void; once(e: string, f: () => void): void; triggerRepaint(): void; getLayer(id: string): unknown; project(c: number[]): { x: number; y: number }; queryRenderedFeatures(o: object): { geometry: { type: string; coordinates: number[] }; properties: Record<string, unknown> }[]; getContainer(): HTMLElement }
declare global { interface Window { testMap?: Hook } }

/** The app's map, found through React, moved to a place. */
async function openAt(page: Page, center: [number, number], zoom: number, layers: ('cameras' | 'live')[] = []) {
  await page.addInitScript((on) => { for (const l of on) if (localStorage.getItem(`kova.layer.${l}`) === null) localStorage.setItem(`kova.layer.${l}`, '1') }, layers)
  // The app starts there, rather than drawing somewhere else first.
  await page.addInitScript(([[longitude, latitude], z]) => localStorage.setItem('kova.camera.v1', JSON.stringify({ longitude, latitude, zoom: z })), [center, zoom] as const)
  await page.goto('/')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map cannot render')
  await page.waitForFunction(() => {
    const root = document.getElementById('root')!
    type Fiber = { memoizedProps?: { map?: Hook }; child?: Fiber; sibling?: Fiber }
    const find = (f?: Fiber): Hook | undefined => { for (; f; f = f.sibling) { const m = f.memoizedProps?.map; if (m?.jumpTo) return m; const x = find(f.child); if (x) return x } }
    window.testMap = find((root as unknown as Record<string, Fiber>)[Object.keys(root).find((k) => k.startsWith('__reactContainer'))!])
    return !!window.testMap
  }, undefined, { timeout: 60_000 })
  await page.evaluate(([c, z]) => window.testMap!.jumpTo({ center: c, zoom: z }), [center, zoom] as const)
}
/** Where a layer has drawn something containing `text`, clear of the controls; null until it has. */
const spot = (page: Page, layer: string, text = '') => page.evaluate(([l, t]) => {
  const m = window.testMap!
  if (!m.getLayer(l)) return null
  const { clientWidth: w, clientHeight: h } = m.getContainer()
  const at = m.queryRenderedFeatures({ layers: [l] }).filter((f) => f.geometry.type === 'Point' && JSON.stringify(f.properties).includes(t)).map((f) => m.project(f.geometry.coordinates)).filter((p) => p.x > 60 && p.x < w - 120 && p.y > 220 && p.y < h - 120)[0]
  return at ? { x: at.x, y: at.y } : null
}, [layer, text])
async function tap(page: Page, layer: string, text = '') {
  await expect.poll(() => spot(page, layer, text), { timeout: 30_000 }).not.toBeNull()
  const p = (await spot(page, layer, text))!
  await page.mouse.click(p.x, p.y)
}

test('a speed camera on the map says what it is, and the layer turns off', async ({ page }) => {
  await openAt(page, [-73.8526, 40.7368], 15, ['cameras'])
  await tap(page, 'kova-map-camera-pins', '"limit":"35"')
  const card = page.getByRole('group', { name: /radar|speed/i })
  await expect(card).toContainText('Speed Camera')
  await expect(card).toContainText('35')
  await expect(card).toContainText('Faces east')
  await expect(card).toContainText('OpenStreetMap contributors')
  await (await openLayers(page)).getByRole('button', { name: 'Speed cams' }).click()
  await expect.poll(() => page.evaluate(() => !!window.testMap!.getLayer('kova-map-camera-pins'))).toBe(false)
})

test('the Transit layer names a station\'s lines', async ({ page }) => {
  await openAt(page, [-73.9874, 40.7553], 15)
  await (await openLayers(page)).getByRole('button', { name: 'Transit', exact: true }).click()
  await leaveLayers(page)
  await tap(page, 'kova-city-badges', 'Times Sq-42 St')
  const card = page.getByRole('group', { name: 'Times Sq-42 St station' })
  for (const line of ['1', '7', 'N']) await expect(card.getByText(line, { exact: true })).toBeVisible()
})

// Its own test: each draws a map, and two don't always fit in one test's minute.
test('the Transit layer is remembered, and is there in London', async ({ page }) => {
  await openAt(page, [-73.9874, 40.7553], 15)
  const transit = (await openLayers(page)).getByRole('button', { name: 'Transit', exact: true })
  await transit.click()
  await expect(transit).toHaveAttribute('aria-pressed', 'true')
  await openAt(page, [-0.1246, 51.508], 14)
  await expect.poll(() => spot(page, 'kova-city-beads'), { timeout: 30_000 }).not.toBeNull()
})

test('Grand Central has its floors, and a station abroad has too', async ({ page }) => {
  await openAt(page, [-73.9772, 40.7527], 17.3)
  await page.locator('.floor-button').click({ timeout: 30_000 })
  await page.getByRole('option', { name: /^Floor B1/ }).or(page.getByRole('button', { name: /^Floor B1/ })).or(page.getByRole('radio', { name: /^Floor B1/ })).first().click()
  await expect(page.locator('.floor-button')).toHaveAttribute('aria-label', /B1.*Grand Central|Close/)
  // The dining level is a dozen shapes; choosing it still clears the building off it and veils the street.
  await expect.poll(() => spot(page, 'indoor-poi-labels', 'Shake Shack'), { timeout: 30_000 }).not.toBeNull()
  await expect.poll(() => page.evaluate(() => { const m = window.testMap as unknown as { getConfigProperty(a: string, b: string): unknown; getPaintProperty(a: string, b: string): unknown[] }; return [m.getConfigProperty('basemap', 'show3dObjects'), Number(m.getPaintProperty('indoor-veil', 'fill-opacity').at(-1)) > 0] })).toEqual([false, true])
  await page.evaluate(() => window.testMap!.jumpTo({ center: [13.3694, 52.5251], zoom: 17 }))
  await expect(page.getByRole('button', { name: 'Browse Berlin Hbf' })).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => spot(page, 'indoor-poi-labels'), { timeout: 30_000 }).not.toBeNull()
})

const CORS = { 'Access-Control-Allow-Origin': '*' }
/** Tower's answer with one switch off. */
const tower = (page: Page, features: object) => page.route('**/rest/v1/app_config*', (r) => r.fulfill({ json: [{ key: 'features', value: features }], headers: CORS }))
const liveCamera = (page: Page) => page.route('**/functions/v1/google/nyc/cameras', (r) => r.fulfill({ json: [{ id: 'test-1', name: 'Broadway @ 23 St', latitude: 40.7415, longitude: -73.9893, area: 'Manhattan', isOnline: 'true', imageUrl: 'https://webcams.nyctmc.org/api/cameras/test-1/image' }], headers: CORS }))

/** Toronto's pictures, answered here; what was asked for is counted. */
async function torontoPictures(page: Page) {
  const asked: string[] = []
  await page.route('https://opendata.toronto.ca/**', (r) => { asked.push(r.request().url()); return r.fulfill({ body: PIXEL, contentType: 'image/png' }) })
  return asked
}
const strip = (page: Page) => page.getByRole('region', { name: 'Live traffic cameras' })

test('no cameras until asked, then a strip of the nearest and a picture the map stays free beside', async ({ page }) => {
  const asked = await torontoPictures(page)
  await openAt(page, [-79.38, 43.653], 14)
  await expect(page.locator('.live-dock')).toHaveCount(0)
  expect(await page.evaluate(() => ['kova-map-camera-pins', 'kova-map-camera-dots'].some((l) => !!window.testMap!.getLayer(l)))).toBe(false)
  await (await openLayers(page)).getByRole('button', { name: 'Live cams' }).click()
  await leaveLayers(page)
  await expect(strip(page)).toContainText(/Nearest 12 of \d+/, { timeout: 30_000 })
  await expect(strip(page)).toContainText('City of Toronto')
  await expect(strip(page).getByRole('listitem')).toHaveCount(12)
  // Only what is scrolled into the strip is asked for.
  await expect.poll(() => asked.length).toBeGreaterThan(0)
  expect(new Set(asked.map((u) => u.split('?')[0])).size).toBeLessThan(12)
  // No carpet: a mark for each picture at most, and dots for the rest.
  await expect.poll(() => spot(page, 'kova-live-camera-dots'), { timeout: 30_000 }).not.toBeNull()
  expect(await page.evaluate(() => window.testMap!.queryRenderedFeatures({ layers: ['kova-live-camera-pins'] }).length)).toBeLessThanOrEqual(12)

  await strip(page).getByRole('button').filter({ has: page.locator('.live-thumb') }).first().click()
  const picture = page.getByRole('dialog', { name: /^Traffic camera: / })
  await expect(picture.getByRole('img', { name: /^Latest picture from / })).toBeVisible()
  await expect(picture.getByRole('link', { name: 'Open Government Licence – Toronto' })).toBeVisible()
  // The picture takes a corner, and the map answers beside it.
  const box = (await picture.boundingBox())!, { width, height } = page.viewportSize()!
  expect(box.width * box.height).toBeLessThan(width * height * 0.25)
  const zoom = () => page.evaluate(() => JSON.parse(localStorage.getItem('kova.camera.v1')!).zoom as number)
  const before = await zoom()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect.poll(zoom, { timeout: 15_000 }).toBeGreaterThan(before)
  const first = await picture.getAttribute('aria-label')
  await picture.getByRole('button', { name: 'Next camera' }).click()
  await expect(picture).not.toHaveAttribute('aria-label', first!)
  await page.keyboard.press('Escape')
  await expect(picture).toHaveCount(0)
  await strip(page).getByRole('button', { name: 'Turn live cameras off' }).click()
  await expect(page.locator('.live-dock')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('kova.layer.live'))).toBe('0')
})

test('a region shows counts that open up, and asks for no pictures', async ({ page }) => {
  const asked: string[] = []
  await page.route('https://cwwp2.dot.ca.gov/**', (r) => { asked.push(r.request().url()); return r.fulfill({ body: PIXEL, contentType: 'image/png' }) })
  await openAt(page, [-118.25, 34.05], 9, ['live'])
  await expect(strip(page)).toContainText('Zoom in for pictures', { timeout: 30_000 })
  await tap(page, 'kova-live-camera-counts')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('kova.camera.v1')!).zoom as number), { timeout: 15_000 }).toBeGreaterThan(9.9)
  expect(asked).toEqual([])
})

test('a New York camera opens its picture, named by its corner, and closes', async ({ page }) => {
  await liveCamera(page)
  await page.route('**/api/cameras/test-1/image*', (r) => r.fulfill({ body: PIXEL, contentType: 'image/png' }))
  await openAt(page, [-73.9893, 40.7415], 17, ['live'])
  await tap(page, 'kova-live-camera-dots', 'test-1')
  const card = page.getByRole('dialog', { name: 'Traffic camera: Broadway @ 23 St' })
  await expect(card.getByRole('img', { name: /Live picture from Broadway/ })).toBeVisible()
  await expect(card.getByText('Live', { exact: true })).toBeVisible()
  await card.getByRole('button', { name: 'Close' }).click()
  await expect(card).toHaveCount(0)
})

test('on a phone the strip starts folded', async ({ page }) => {
  await torontoPictures(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await openAt(page, [-79.38, 43.653], 14, ['live'])
  const pill = page.getByRole('button', { name: /^Live cameras/ })
  await expect(pill).toBeVisible({ timeout: 30_000 })
  await expect(strip(page)).toHaveCount(0)
  await pill.click()
  await expect(strip(page).getByRole('listitem').first()).toBeVisible({ timeout: 30_000 })
  await strip(page).getByRole('button', { name: 'Fold the pictures away' }).click()
  await expect(strip(page)).toHaveCount(0)
})

test('Tower turns the live cameras off and leaves the rest', async ({ page }) => {
  await tower(page, { toll_traffic_cameras: false })
  await openAt(page, [-73.985, 40.74], 12.6, ['cameras', 'live'])
  await expect.poll(() => spot(page, 'kova-map-camera-pins', 'fixedRadar'), { timeout: 30_000 }).not.toBeNull()
  await expect(page.locator('.live-dock')).toHaveCount(0)
  const menu = await openLayers(page)
  await expect(menu.getByRole('button', { name: 'Speed cams' })).toBeVisible()
  await expect(menu.getByRole('button', { name: 'Live cams' })).toHaveCount(0)
})

test('Tower turns both camera layers off, buttons and all', async ({ page }) => {
  await tower(page, { map_cameras: false })
  await openAt(page, [-73.985, 40.74], 12.6, ['cameras', 'live'])
  const menu = await openLayers(page)
  await expect(menu.getByRole('button', { name: 'Transit', exact: true })).toBeVisible()
  await expect(menu.getByRole('button', { name: /cams$/ })).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => !!window.testMap!.getLayer('kova-map-camera-pins'))).toBe(false)
  await expect(page.locator('.live-dock')).toHaveCount(0)
})

test('bus routes run under the rail lines, with their numbers', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kova.layer.transit', '1'))
  await openAt(page, [-73.985, 40.745], 14.6)
  const drawn = (layer: string) => page.evaluate((l) => (window.testMap!.getLayer(l) ? window.testMap!.queryRenderedFeatures({ layers: [l] }).map((f) => String(f.properties.label)) : []), layer)
  await expect.poll(async () => (await drawn('kova-bus-numbers')).some((l) => /\bM\d+/.test(l)), { timeout: 30_000 }).toBe(true)
  expect((await drawn('kova-bus-routes')).length).toBeGreaterThan(10)
  await page.evaluate(() => window.testMap!.jumpTo({ center: [-73.985, 40.745], zoom: 12 }))
  await expect.poll(async () => (await drawn('kova-bus-routes')).length).toBe(0)
})

test('Penn Station goes down to its platforms', async ({ page }) => {
  await openAt(page, [-73.9935, 40.7506], 17)
  await expect(page.getByRole('button', { name: 'Browse Penn Station' })).toBeVisible({ timeout: 30_000 })
  await page.locator('.floor-button').click({ timeout: 30_000 })
  await page.getByRole('radio', { name: /^Floor B3/ }).click()
  await expect.poll(() => spot(page, 'indoor-platforms', 'Platform'), { timeout: 30_000 }).not.toBeNull()
})
