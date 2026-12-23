import { expect, test } from './fixtures'

// Newark's gates are on a floor called "M", which OpenStreetMap doesn't know: only the plan's own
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
  await expect(page.getByText('EWR Terminal B, Level M')).toBeVisible()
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
  await expect(page.getByText('EWR Terminal B, Level M')).toBeVisible()
})

test('on a short landscape phone a tapped place moves out from under its card', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/?place=40.6885,-74.1767&q=Gate%20B45')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map (and its floors) cannot render')
  await page.getByRole('search').getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Browse EWR' }).click({ timeout: 30_000 })
  const directory = page.getByRole('region', { name: /Newark Liberty/ })
  await directory.getByRole('searchbox').fill('gate b45')
  await directory.getByRole('button', { name: /^\S*\s*B45/ }).click()
  await expect(page.locator('.floor-button')).toHaveAttribute('aria-label', /^Floor M, .*Terminal B/, { timeout: 30_000 })
  // Turned on its side, the pick is in the middle: under where the card opens.
  await page.setViewportSize({ width: 640, height: 320 })
  await page.getByRole('button', { name: 'B45, show details' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gate B45')
  // The whole pin shows between the search box and the card.
  await expect.poll(async () => {
    const [pin, card, search] = await Promise.all(['.kova-pin', '.side-panel', '.search-wrap'].map((s) => page.locator(s).boundingBox()))
    return !!pin && !!card && !!search && pin.y >= search.y + search.height && pin.y + pin.height <= card.y
  }, { timeout: 10_000 }).toBe(true)
})
