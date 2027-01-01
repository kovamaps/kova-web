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
/** On a phone the strip starts folded and a sheet covers it; 'on a phone the strip starts folded' and the widths below are for that. */
const roomForStrip = (page: Page) => test.skip(page.viewportSize()!.width < 760, 'The strip starts folded on a phone')
const strip = (page: Page) => page.getByRole('region', { name: 'Live traffic cameras' })

test('no cameras until asked, then a strip of the nearest and a picture the map stays free beside', async ({ page }) => {
  roomForStrip(page)
  const asked = await torontoPictures(page)
  await openAt(page, [-79.38, 43.653], 14)
  await expect(page.locator('.live-dock')).toHaveCount(0)
  expect(await page.evaluate(() => ['kova-map-camera-pins', 'kova-map-camera-dots'].some((l) => !!window.testMap!.getLayer(l)))).toBe(false)
  await (await openLayers(page)).getByRole('button', { name: 'Live cams' }).click()
  await leaveLayers(page)
  await expect(strip(page)).toContainText(/Nearest 12 of \d+/, { timeout: 30_000 })
  await expect(strip(page)).toContainText('Open Government Licence – Toronto')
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
  // The map was zoomed meanwhile: the strip takes in its new cameras, and with fewer of them its buttons move.
  await page.waitForTimeout(1000)
  await strip(page).getByRole('button', { name: 'Turn live cameras off' }).click()
  await expect(page.locator('.live-dock')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('kova.layer.live'))).toBe('0')
})

test('a region shows counts that open up, and asks for no pictures', async ({ page }) => {
  roomForStrip(page)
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

// Mapbox's terms want its mark readable, and a picture is no use off the screen.
for (const [width, height] of [[390, 844], [820, 1180], [1000, 800], [1280, 800], [1366, 650], [1280, 600], [844, 390]] as const) for (const where of ['map', 'drive', 'indoor button'] as const) test(`${width}×${height} px, ${where}: strip, picture and Mapbox's mark are all on screen, none over another`, async ({ page, isMobile, browserName }) => {
  // It sets its own sizes: two engines are enough.
  test.skip(isMobile || browserName === 'firefox')
  await torontoPictures(page)
  await page.setViewportSize({ width, height })
  await page.addInitScript(([w]) => { localStorage.setItem('kova.layer.live', '1'); localStorage.setItem('kova.camera.v1', JSON.stringify(w === 'indoor button' ? { latitude: 43.6544, longitude: -79.3807, zoom: 16 } : { latitude: 43.66, longitude: -79.42, zoom: 13 })) }, [where])
  await page.goto(where === 'drive' ? '/?from=43.6453,-79.3806&to=43.6677,-79.3948&mode=driving' : '/')
  // A phone on its side sees no camera at that zoom, so no strip.
  test.skip(height < 500 && where === 'indoor button')
  const mark = page.locator('.mapboxgl-ctrl-logo'), dock = page.locator('.live-dock')
  await expect(mark).toBeVisible({ timeout: 30_000 })
  if (where === 'indoor button') await expect(page.locator('.indoor-browse')).toBeVisible({ timeout: 30_000 })
  const clear = () => expect.poll(async () => {
    const d = await dock.boundingBox(), m = await mark.boundingBox()
    if (!m) return 'no mark yet'
    const on = (b: { x: number; y: number; width: number; height: number }) => b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height
    if (!on(m)) return `mark off screen: ${JSON.stringify(m)}`
    if (!d) return null
    if (!on(d)) return `dock off screen: ${JSON.stringify(d)}`
    // The strip's box is as wide as it may get: only what shows of it counts.
    const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.live-dock, .side-panel, .search-wrap, .chips-wrap, .indoor-browse, .mapboxgl-ctrl-logo, .layers-wrap')?.className ?? 'something else', [m.x + m.width / 2, m.y + m.height / 2])
    if (!/mapboxgl-ctrl-logo/.test(top)) return `mark under ${top}`
    // A phone's sheet covers the credits' button with or without a picture.
    const i = await page.locator('.mapboxgl-ctrl-attrib-button').boundingBox()
    const over = i && await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.live-dock'), [i.x + i.width / 2, i.y + i.height / 2])
    if (over) return 'credits under the dock'
    // Its name is at the top, where a short window has the search box.
    const name = await page.locator('.live-dock header strong').boundingBox({ timeout: 500 }).catch(() => null)
    const reads = !name || await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.live-dock'), [name.x + 8, name.y + name.height / 2])
    return reads ? null : 'the camera\'s name is covered'
  }, { timeout: 15_000 }).toBeNull()
  await clear()
  if (width < 760 && where === 'drive') {
    await page.getByText('Details', { exact: true }).first().click()
    await page.locator('.route-webcams summary').click({ timeout: 30_000 })
    await page.locator('.route-webcams button').first().click()
  } else {
    if (width < 760) await page.getByRole('button', { name: /^Live cameras/ }).click()
    await expect(page.locator('.live-card').first()).toBeVisible({ timeout: 30_000 })
    await clear()
    await page.locator('.live-card').first().click()
  }
  await expect(page.getByRole('dialog', { name: /^Traffic camera: / })).toBeVisible()
  await clear()
  // The Layers menu is there to use beside an open picture. A phone's sheet covers its button.
  if (width >= 760 && height > 500) {
    const menu = await openLayers(page)
    for (const b of await menu.locator('button:enabled').all()) await b.click({ trial: true, timeout: 3000 })
    await page.mouse.move(width - 100, 300)
  }
  await page.getByRole('dialog', { name: /^Traffic camera: / }).getByRole('button', { name: 'Close' }).click({ timeout: 5000 })
  await expect(page.getByRole('dialog', { name: /^Traffic camera: / })).toHaveCount(0)
})

test('opening and closing a picture asks for nothing twice, and the keyboard comes back to its card', async ({ page }) => {
  roomForStrip(page)
  const asked = await torontoPictures(page)
  await openAt(page, [-79.38, 43.653], 14, ['live'])
  const card = strip(page).locator('.live-card').nth(1)
  await expect(card.locator('img')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1500)
  const id = (await card.getAttribute('data-camera'))!, before = asked.length
  await card.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: /^Traffic camera: / }).getByRole('img')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator(`[data-camera="${id}"]`)).toBeFocused()
  await page.waitForTimeout(1000)
  expect(asked.length).toBe(before)
  await strip(page).getByRole('button', { name: 'Fold the pictures away' }).press('Enter')
  await expect(page.getByRole('button', { name: /^Live cameras/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(strip(page).getByRole('button', { name: 'Fold the pictures away' })).toBeFocused()
  await strip(page).getByRole('button', { name: 'Turn live cameras off' }).press('Enter')
  await expect(page.getByRole('button', { name: /Layers: show/ })).toBeFocused()
})

test('closing directions with a picture open brings back every camera\'s dot', async ({ page }) => {
  roomForStrip(page)
  await torontoPictures(page)
  await openAt(page, [-79.38, 43.653], 14, ['live'])
  await page.goto('/?from=43.6453,-79.3806&to=43.6677,-79.3948&mode=driving')
  await expect(strip(page)).toContainText('on this drive', { timeout: 30_000 })
  await strip(page).locator('.live-card').first().click()
  await page.getByRole('button', { name: 'Close directions' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.waitForFunction(() => {
    const root = document.getElementById('root')!
    type Fiber = { memoizedProps?: { map?: Hook }; child?: Fiber; sibling?: Fiber }
    const find = (f?: Fiber): Hook | undefined => { for (; f; f = f.sibling) { const m = f.memoizedProps?.map; if (m?.jumpTo) return m; const x = find(f.child); if (x) return x } }
    window.testMap = find((root as unknown as Record<string, Fiber>)[Object.keys(root).find((k) => k.startsWith('__reactContainer'))!])
    return !!window.testMap
  })
  await expect.poll(() => page.evaluate(() => window.testMap!.queryRenderedFeatures({ layers: ['kova-live-camera-dots', 'kova-live-camera-counts'] }).length), { timeout: 20_000 }).toBeGreaterThan(5)
})

/** A browser with WebGL off: no map, and the rest of the app still works. */
const noWebGL = (page: Page) => page.addInitScript(() => {
  const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) => unknown
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) { return kind.includes('webgl') ? null : get.call(this, kind, ...rest) } as typeof HTMLCanvasElement.prototype.getContext
})

for (const map of [true, false]) test(`a drive whose camera list is late says it is looking, and one that fails says so${map ? '' : ', without a map too'}`, async ({ page }) => {
  roomForStrip(page)
  if (!map) await noWebGL(page)
  await page.addInitScript(() => localStorage.setItem('kova.layer.live', '1'))
  let answer = () => {}
  const held = new Promise<void>((r) => { answer = r })
  await page.route('**/live-cameras/toronto.json', async (r) => { await held; await r.fulfill({ status: 503 }) })
  const asked = page.waitForRequest('**/live-cameras/toronto.json', { timeout: 60_000 })
  await page.goto('/?from=43.6453,-79.3806&to=43.6677,-79.3948&mode=driving')
  await expect(page.locator('.live-dock')).toContainText('Looking for cameras', { timeout: 30_000 })
  // It says so from the start: what follows is about the list having been asked for.
  await asked
  await page.waitForTimeout(2000)
  await expect(page.locator('.live-dock')).not.toContainText('None on this drive')
  answer()
  await expect(page.locator('.live-dock')).toContainText('Could not be loaded', { timeout: 30_000 })
})

test('without a map there is no strip looking for what is in view', async ({ page }) => {
  await noWebGL(page)
  await page.addInitScript(() => localStorage.setItem('kova.layer.live', '1'))
  await page.goto('/')
  await expect(page.getByText('The map can’t be shown')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.live-dock')).toHaveCount(0)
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
