import { expect, mockDetails, test, type Page } from './fixtures'

// The place card must keep every fact, photo and action, whatever its design.

const PLACE = '/?place=40.7484,-73.9857&q=Test%20Cafe'
const LONG = 'A long review that goes on. '.repeat(20)

async function fullPlace(page: Page, change: (place: Record<string, unknown>) => void = () => {}) {
  await page.route('**/functions/v1/google/places/search', (r) => {
    const { query, near } = r.request().postDataJSON()
    const place = {
      ...mockDetails(query, near), formattedAddress: '1 Test Street, New York, NY', priceLevel: 'PRICE_LEVEL_MODERATE', internationalPhoneNumber: '+1 212-555-0142', websiteUri: 'https://www.example.com/menu',
      reviews: [{ rating: 5, relativePublishTimeDescription: 'a week ago', text: { text: 'Great test place.' }, authorAttribution: { displayName: 'Tester' } }, { rating: 2, relativePublishTimeDescription: 'a year ago', text: { text: LONG }, authorAttribution: { displayName: 'Writer' } }],
    }
    change(place)
    return r.fulfill({ json: { places: [place] } })
  })
}

test('the place card shows every detail, photo, review and action', async ({ page }) => {
  await fullPlace(page)
  await page.goto(PLACE)
  const card = page.locator('.place')
  await expect(card.getByRole('heading', { level: 1 })).toHaveText('Test Cafe')
  for (const text of ['Point of interest', '$$', '4.6', '1 Test Street, New York, NY', '+1 212-555-0142', 'example.com', '40.74840, -73.98570', 'A place made up for tests.', 'Photo by Kova test', 'Great test place.', 'Tester', 'a week ago', 'Place details and photos from Google.']) {
    await expect(card.getByText(text, { exact: true }).first()).toBeVisible()
  }
  await expect(card.locator('.status')).toContainText('Open')
  await expect(card.getByRole('link', { name: /Phone/ })).toHaveAttribute('href', 'tel:+1212-555-0142')
  await expect(card.getByRole('link', { name: /Website/ })).toHaveAttribute('href', 'https://www.example.com/menu')
  await expect(card.getByRole('link', { name: /More reviews on Google/ })).toBeVisible()
  await expect(card.getByRole('link', { name: /Open this location in Google Maps/ })).toBeVisible()
  for (const name of ['Directions', 'Save', 'Nearby', 'Send to phone', 'Share']) await expect(card.getByRole('button', { name, exact: true })).toBeVisible()

  await expect(card.locator('.photo-grid button')).toHaveCount(3)
  await card.getByRole('button', { name: 'Next photo' }).click()
  await expect(card.locator('.hero-nav')).toContainText('2/3')
  await card.getByRole('button', { name: 'Show photo 3 of 3' }).click()
  await expect(card.locator('.hero-nav')).toContainText('3/3')

  const hours = card.getByRole('button', { name: /^Hours/ })
  await expect(hours).toHaveAttribute('aria-expanded', 'false')
  await hours.click()
  await expect(card.locator('.week tr')).toHaveCount(7)
  await expect(card.locator('.week')).toContainText('Monday')

  await card.getByRole('button', { name: 'Read more' }).click()
  await expect(card.getByRole('button', { name: 'Show less' })).toBeVisible()
})

test('a closed place says so instead of showing hours status', async ({ page }) => {
  await fullPlace(page, (p) => { p.businessStatus = 'CLOSED_TEMPORARILY' })
  await page.goto(PLACE)
  await expect(page.locator('.status')).toHaveText('Temporarily closed')
})

test('a saved place can be edited from its card', async ({ page }) => {
  await fullPlace(page)
  await page.goto(PLACE)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Edit saved place' }).click()
  await page.getByRole('radio', { name: 'Home' }).check()
  await page.getByRole('textbox', { name: 'Name' }).fill('My spot')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('My spot')
  await expect(page.locator('.place-head')).toContainText('Home')
})

test('the layers panel opens by touch and by keyboard, and Escape closes only it', async ({ browser, browserName }) => {
  // Safari on a Mac tabs to buttons only with Option held, unless the user changes a setting.
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
  const context = await browser.newContext({ serviceWorkers: 'block', hasTouch: true, viewport: { width: 1024, height: 768 } })
  const page = await context.newPage()
  await page.goto(PLACE)
  const layers = page.getByRole('button', { name: /^Layers/ })
  await layers.tap()
  await expect(page.getByRole('button', { name: 'Satellite' })).toBeVisible()
  await layers.tap()
  await expect(page.getByRole('button', { name: 'Satellite' })).toHaveCount(0)
  await layers.focus()
  await page.keyboard.press('Enter')
  // Tab goes straight into the panel, and an option can be chosen from there.
  await page.keyboard.press(tab)
  await expect(page.getByRole('button', { name: 'Map', exact: true })).toBeFocused()
  await page.keyboard.press(tab)
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Satellite' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Satellite' })).toHaveCount(0)
  await expect(layers).toBeFocused()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await context.close()
})

test('on a phone the sheet handle expands and shrinks the card', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await page.goto(PLACE)
  const height = () => page.locator('.side-panel').evaluate((el) => Math.round(el.getBoundingClientRect().height))
  await page.getByRole('button', { name: 'Expand panel' }).click()
  await expect.poll(height).toBe(776)
  await page.getByRole('button', { name: 'Show more of the map' }).click()
  await expect.poll(height).toBeLessThan(500)
  // A new destination needs the map again.
  await page.getByRole('button', { name: 'Expand panel' }).click()
  await page.getByRole('button', { name: 'Directions', exact: true }).last().click()
  await expect(page.getByRole('button', { name: 'Expand panel' })).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(height).toBeLessThan(600)
  await context.close()
})

test('the photo is not requested until its frame is on screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 340 })
  await fullPlace(page)
  let photos = 0
  page.on('request', (r) => { if (r.url().includes('/places/photo')) photos++ })
  await page.goto(PLACE)
  await expect(page.locator('.hero .photo-slot')).toHaveCount(1)
  await page.waitForTimeout(500)
  expect(photos).toBe(0)
  await page.locator('.hero').scrollIntoViewIfNeeded()
  await expect(page.locator('.hero img')).toBeVisible()
  expect(photos).toBeGreaterThan(0)
})

test('the layers panel is usable in short windows', async ({ page }) => {
  for (const size of [{ width: 800, height: 320 }, { width: 667, height: 375 }, { width: 1024, height: 600 }]) {
    await page.setViewportSize(size)
    await page.goto('/')
    await page.getByRole('button', { name: /^Layers/ }).hover()
    expect(await page.locator('.layers-panel').evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0)
    // A real click, so anything lying over the panel fails this.
    await page.getByRole('button', { name: 'Satellite' }).click()
    await expect(page.getByRole('button', { name: 'Satellite' })).toHaveAttribute('aria-pressed', 'true')
  }
})

test('a collapsed panel comes back when the window becomes phone sized', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(PLACE)
  await page.getByRole('button', { name: 'Collapse side panel' }).click()
  await expect(page.locator('.place')).toBeHidden()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
})

test('after midnight, the hours row shows the night still under way', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 23, 1)) // Wednesday, 1 AM
  await page.route('**/functions/v1/google/places/search', (r) => {
    const { query, near } = r.request().postDataJSON()
    const place = mockDetails(query, near)
    place.currentOpeningHours = { openNow: true, weekdayDescriptions: ['Monday: Closed', 'Tuesday: 6:00 PM – 2:00 AM', 'Wednesday: Closed', 'Thursday: Closed', 'Friday: Closed', 'Saturday: Closed', 'Sunday: Closed'] }
    return r.fulfill({ json: { places: [place] } })
  })
  await page.goto('/?place=40.7484,-73.9857&q=Night%20Bar')
  await expect(page.locator('.place-head')).toContainText('Closes 2:00 AM')
  const hours = page.getByRole('button', { name: /^Hours/ })
  await expect(hours).toContainText('6:00 PM – 2:00 AM')
  await hours.click()
  await expect(page.locator('.week [aria-current]')).toContainText('Tuesday')
})
