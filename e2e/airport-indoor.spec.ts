import type { Locator } from '@playwright/test'
import { expect, test } from './fixtures'

// Newark's gates are on a floor the tiles call "M" (the mezzanine), which OpenStreetMap doesn't know: only the plan's own
// label for the gate says so. Needs live Mapbox tiles, as the other airport tests do.
test('a gate picked in Browse opens on the floor the plan has it on', async ({ page }) => {
  const lookups: string[] = []
  page.on('request', (r) => { if (/functions\/v1\/google\/places\/search/.test(r.url())) lookups.push(r.url()) })
  await page.goto('/?place=40.6885,-74.1767&q=Gate%20B45')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map (and its floors) cannot render')
  await page.getByRole('search').getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Browse EWR' }).click({ timeout: 30_000 })
  const directory = page.getByRole('region', { name: /Newark Liberty/ })
  await directory.getByRole('searchbox').fill('gate b45')
  await directory.getByRole('button', { name: /^\S*\s*B45/ }).click()
  await expect(page.locator('.floor-button')).toHaveAttribute('aria-label', /^Floor M, .*Terminal B/, { timeout: 30_000 })
  // The card for it says the plan's floor and asks Google nothing.
  await page.getByRole('button', { name: 'B45, show details' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gate B45')
  await expect(page.getByText('EWR Terminal B, Mezzanine')).toBeVisible()
  expect(lookups).toEqual([])
  // A phone's card takes the bottom of the screen, Browse's place with it.
  if (page.viewportSize()!.width < 760) await expect(page.locator('.indoor-browse')).toBeHidden()
})

// The window can change size while the app loads with the map still hidden.
test('the map fills a window resized while loading', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.goto('/')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map cannot render')
  await page.locator('.map canvas').first().waitFor({ state: 'attached' })
  const hide = (display: string) => page.locator('.map').evaluate((el, d) => { el.style.display = d }, display)
  await hide('none')
  await page.setViewportSize({ width: 640, height: 620 })
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await hide('')
  await expect.poll(() => page.locator('.map canvas').first().evaluate((c) => [c.clientWidth, c.clientHeight])).toEqual([640, 620])
})

test('a place picked beside an open card lands clear of it', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto('/?place=40.6885,-74.1767&q=Gate%20B45')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map (and its floors) cannot render')
  await page.getByRole('button', { name: 'Browse EWR' }).click({ timeout: 30_000 })
  const directory = page.getByRole('region', { name: /Newark Liberty/ })
  await directory.getByRole('searchbox').fill('gate b45')
  await directory.getByRole('button', { name: /^\S*\s*B45/ }).click()
  // The pin's foot stands in the exact middle of the map beside the card, once the plan has its spot.
  const marker = page.getByRole('button', { name: 'B45, show details' })
  await expect(page.locator('.floor-button')).toHaveAttribute('aria-label', /^Floor M, .*Terminal B/, { timeout: 30_000 })
  await expect.poll(async () => {
    const [pin, card] = await Promise.all([marker.boundingBox(), page.locator('.side-panel').boundingBox()])
    if (!pin || !card) return null
    const cardEnd = card.x + card.width
    return Math.max(Math.abs(pin.x + pin.width / 2 - (cardEnd + 1000) / 2), Math.abs(pin.y + pin.height - 400))
  }, { timeout: 10_000 }).toBeLessThanOrEqual(1)
  await marker.click()
  await expect(page.getByText('EWR Terminal B, Mezzanine')).toBeVisible()
})

test('on a short landscape phone a tapped place moves out from under its card', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 320 })
  await page.goto('/?place=40.6885,-74.1767&q=Gate%20B45')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map (and its floors) cannot render')
  await page.getByRole('search').getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Browse EWR' }).click({ timeout: 30_000 })
  const directory = page.getByRole('region', { name: /Newark Liberty/ })
  await directory.getByRole('searchbox').fill('gate b45')
  // The list has hardly any height here, so the row is chosen from the keyboard.
  await directory.getByRole('button', { name: /^\S*\s*B45/ }).press('Enter')
  await expect(page.locator('.floor-button')).toHaveAttribute('aria-label', /^Floor M, .*Terminal B/, { timeout: 30_000 })
  const footAt = (marker: Locator, x: number, y: number) => expect.poll(async () => {
    const pin = await marker.boundingBox()
    return pin && Math.max(Math.abs(pin.x + pin.width / 2 - x), Math.abs(pin.y + pin.height - y))
  }, { timeout: 10_000 }).toBeLessThanOrEqual(1)
  const pick = page.getByRole('button', { name: 'B45, show details' })
  // The pick's foot is in the middle, lower than the card's top will be. The category chips cover
  // the rest of it, so it's tapped at the foot.
  await footAt(pick, 320, 160)
  await page.mouse.click(320, 152)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gate B45')
  // It comes to rest between the search box (58) and the card (134), with all of its 44 px showing.
  const pin = page.locator('.kova-pin')
  await footAt(pin, 320, 113)
  const [box, card, search] = await Promise.all([pin, page.locator('.side-panel'), page.locator('.search-wrap')].map((l) => l.boundingBox()))
  expect(box!.y).toBeGreaterThanOrEqual(search!.y + search!.height)
  expect(box!.y + box!.height).toBeLessThanOrEqual(card!.y)
})

test('the floor button sits under the compass, Browse at the bottom centre', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await page.addInitScript(() => localStorage.setItem('kova.camera.v1', JSON.stringify({ latitude: 40.7753, longitude: -73.8722, zoom: 17 })))
  await page.goto('/')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map (and its floors) cannot render')
  const floor = page.locator('.floor-button'), compass = page.getByRole('button', { name: 'Face north' }), browse = page.getByRole('button', { name: 'Browse LGA' })
  await expect(floor).toHaveAttribute('aria-label', /LGA Terminal B/, { timeout: 30_000 })
  // Both grow into place as they appear, and are measured when they have.
  await page.locator('.rail-indoor').evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))))
  const [f, c] = [(await floor.boundingBox())!, (await compass.boundingBox())!]
  expect([f.x, f.width, f.height]).toEqual([c.x, c.width, c.height])
  expect(f.y - (c.y + c.height)).toBeGreaterThan(0)
  expect(f.y - (c.y + c.height)).toBeLessThan(16)
  // One column with the map's other controls, all one width.
  const rail = await page.locator('.rail-controls > *').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, width: r.width, bottom: r.bottom } }))
  expect(rail).toHaveLength(3)
  for (const r of rail) { expect([r.x, r.width]).toEqual([f.x, f.width]); expect(r.bottom).toBeLessThan(c.y) }
  await expect.poll(async () => { const b = await browse.boundingBox(); return b && Math.abs(b.x + b.width / 2 - 600) }).toBeLessThanOrEqual(1)
  // Floors go by the building's signs: 3A stands between 3 and 4.
  // The gates' floor is "AL" on the signs, "2" in the tiles.
  await floor.click()
  await expect(page.locator('.floor-list button')).toHaveText(['4', '3A', '3', 'AL', '1'])
})

test('"Look Inside" on a terminal flies in to its plan', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  // Newark's Terminal B, as the tiles place it, in the middle of the screen.
  await page.addInitScript(() => localStorage.setItem('kova.camera.v1', JSON.stringify({ latitude: 40.690544, longitude: -74.17643, zoom: 15 })))
  await page.goto('/')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map (and its floors) cannot render')
  await expect(page.getByRole('button', { name: 'Browse EWR' })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.floor-button')).toHaveCount(0)
  // The cue is drawn on the map, so it's tapped where it stands until it has loaded.
  await expect(async () => {
    await page.mouse.click(600, 400)
    await expect(page.locator('.floor-button')).toHaveAttribute('aria-label', /EWR Terminal B/, { timeout: 4000 })
  }).toPass({ timeout: 40_000 })
})

test('every floor of Newark Terminal C is named one way', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.addInitScript(() => localStorage.setItem('kova.camera.v1', JSON.stringify({ latitude: 40.695734, longitude: -74.178269, zoom: 17 })))
  await page.goto('/')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map (and its floors) cannot render')
  await expect(page.locator('.floor-button')).toHaveAttribute('aria-label', /EWR Terminal C/, { timeout: 30_000 })
  await page.locator('.floor-button').click()
  await expect(page.locator('.floor-list button')).toHaveText(['L4', 'L3', 'M', 'L2', 'L1'])
  await page.getByRole('radio', { name: /^Floor M\b/ }).click()
  await expect(page.locator('.floor-button')).toHaveText('M')
})

// As in Apple Maps: a terminal opens on its gates, not on baggage claim, and a mall among its shops.
for (const [what, latitude, longitude, floor] of [
  ['JFK Terminal 4', 40.6437, -73.7823, /^Floor 3, Gates Level, JFK Terminal 4/],
  ['LaGuardia Terminal B', 40.7753, -73.8722, /^Floor AL, Baggage Claim & Gates Level, LGA Terminal B/],
  ['Newark Terminal A', 40.6838, -74.1815, /^Floor L2, Gates Level, EWR Terminal A/],
  ['Tysons Corner Center', 38.9177, -77.2225, /^Floor 1, Tysons Corner Center/],
] as const) test(`${what} opens on its main floor`, async ({ page }) => {
  await page.addInitScript((c) => localStorage.setItem('kova.camera.v1', JSON.stringify(c)), { latitude, longitude, zoom: 17 })
  await page.goto('/')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map (and its floors) cannot render')
  await expect(page.locator('.floor-button')).toHaveAttribute('aria-label', floor, { timeout: 30_000 })
})
