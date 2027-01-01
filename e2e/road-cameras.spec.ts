import { readFileSync } from 'node:fs'
import { expect, test } from './fixtures'

// Cameras and tolls along a drive (iPhone build 77). The data comes from public OpenStreetMap
// servers, so the panel must be honest when they are down and when nothing is mapped.
const route = (status: number, elements: unknown[] = []) => async (r: import('@playwright/test').Route) =>
  status === 200 ? r.fulfill({ json: { elements } }) : r.fulfill({ status, body: 'busy' })

test('a drive says the route could not be checked when the map-data servers are down', async ({ page }) => {
  await page.route('**/api/interpreter', route(504))
  await page.route('**/osm/tools/overpass/api/interpreter', route(504))
  await page.goto('/?from=40.7580,-73.9855&to=40.7484,-73.9857&mode=driving')
  await page.getByText('Details', { exact: true }).first().click()
  const section = page.getByRole('region', { name: 'Cameras and tolls on this route' })
  await expect(section).toContainText('could not be checked right now', { timeout: 30000 })
})

test('a fully checked drive with nothing mapped says so', async ({ page }) => {
  await page.route('**/api/interpreter', route(200))
  await page.route('**/osm/tools/overpass/api/interpreter', route(200))
  await page.goto('/?from=40.7580,-73.9855&to=40.7484,-73.9857&mode=driving')
  await page.getByText('Details', { exact: true }).first().click()
  await expect(page.getByRole('region', { name: 'Cameras and tolls on this route' })).toContainText('none mapped on this route', { timeout: 30000 })
})

test('a mapped speed camera on the drive is listed with its limit', async ({ page }) => {
  // A speed camera right at the start of the drive (no direction tagged, so it covers all round).
  const camera = { type: 'node', id: 4242, lat: 40.758, lon: -73.9855, tags: { highway: 'speed_camera', maxspeed: '25 mph' } }
  await page.route('**/api/interpreter', route(200, [camera]))
  await page.route('**/osm/tools/overpass/api/interpreter', route(200, [camera]))
  await page.goto('/?from=40.7580,-73.9855&to=40.7484,-73.9857&mode=driving')
  await page.getByText('Details', { exact: true }).first().click()
  const section = page.getByRole('region', { name: 'Cameras and tolls on this route' })
  await expect(section).toContainText('Fixed Radar ahead', { timeout: 30000 })
  await expect(section).toContainText('25 mph')
  await expect(section).not.toContainText('none mapped')
})

// From the cities' own lists: a site that watches both ways says so, and whose record it is.
for (const [city, latitude, longitude, card] of [
  ['Chicago', 41.7644, -87.7097, ['Speed Camera', '3450 W 71st St', 'Faces east and west', 'City of Chicago']],
  ['Toronto', 43.74124, -79.51369, ['Red', 'Jane St & Clair Rd', 'City of Toronto']],
  ['Calgary', 51.0412867, -114.0584045, ['Red', 'Macleod Trail and 12 Avenue', 'Faces south', 'City of Calgary']],
  ['Canberra', -35.27941, 149.12925, ['Red', 'Northbourne Avenue / London Circuit', 'ACT Government']],
] as const) test(`${city}'s own cameras are on the map`, async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await page.addInitScript((c) => { localStorage.setItem('kova.camera.v1', JSON.stringify(c)); localStorage.setItem('kova.layer.cameras', '1') }, { latitude, longitude, zoom: 16.5 })
  await page.goto('/')
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'))
  test.skip(!webgl, 'No WebGL in this browser, so the map cannot render')
  // The pin is drawn on the map, so it's tapped where it stands until it has loaded.
  await expect(async () => {
    await page.mouse.click(600, 400)
    await expect(page.locator('.camera-card')).toBeVisible({ timeout: 2500 })
  }).toPass({ timeout: 40_000 })
  for (const line of card) await expect(page.locator('.camera-card')).toContainText(line)
  // The day the city's list was read, not OpenStreetMap's.
  const { osmBase, asOf } = JSON.parse(readFileSync('public/cameras/index.json', 'utf8')) as { osmBase: string; asOf: Record<string, string> }
  const said = (day: string) => new Date(day).toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
  const source = page.locator('.camera-card-source'), day = said(asOf[city === 'Canberra' ? 'ACT Government' : `City of ${city}`])
  await expect(source).toContainText(`as of ${day}`)
  if (said(osmBase) !== day) await expect(source).not.toContainText(said(osmBase))
  // CC BY 4.0 asks for the dataset, its licence, and that it was changed.
  if (city === 'Canberra') {
    await expect(source).toContainText('Modified by Kova')
    await expect(source.getByRole('link', { name: /Traffic speed camera locations/ })).toHaveAttribute('href', 'https://www.data.act.gov.au/d/426s-vdu4')
    await expect(source.getByRole('link', { name: /Creative Commons Attribution 4\.0/ })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/')
  } else await expect(source.getByRole('link')).toHaveCount(0)
})
