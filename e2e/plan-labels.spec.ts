import { expect, test, type Page } from './fixtures'

// Mapbox Standard's own names can't be kept off one place on the map, so while a floor plan shows they are
// off and ours stand in for them, clipped to the ground the plan doesn't cover (src/lib/planStreets.ts).
// These look at the finished map: what it says it drew, and the pixels.
type Names = { zoom: number; onPlan: string[]; around: Record<string, number>; base: Record<string, unknown> }
const LAYERS = ['kova-plan-streets', 'kova-plan-numbers', 'kova-plan-blocks', 'kova-plan-waters', 'kova-plan-nature']

/** Opens the map there and leaves its Map object in `window.planMap`: React keeps it beside the page's own
 *  elements, and the app itself offers it to nobody. */
async function openPlan(page: Page, at: { latitude: number; longitude: number; zoom: number }, floor: RegExp) {
  await page.setViewportSize({ width: 1200, height: 800 })
  await page.addInitScript((c) => localStorage.setItem('kova.camera.v1', JSON.stringify(c)), at)
  await page.goto('/')
  test.skip(!(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))), 'No WebGL in this browser, so the map (and its floors) cannot render')
  await expect(page.locator('.floor-button')).toHaveAttribute('aria-label', floor, { timeout: 45_000 })
  await page.evaluate(() => {
    interface Fiber { memoizedProps?: { map?: { queryRenderedFeatures?: unknown } }; child?: Fiber; sibling?: Fiber }
    const root = document.getElementById('root')!, key = Object.keys(root).find((k) => k.startsWith('__reactContainer$'))!
    const todo = [(root as unknown as Record<string, Fiber>)[key]]
    while (todo.length) {
      const f = todo.pop()!
      if (f.memoizedProps?.map?.queryRenderedFeatures) { Object.assign(window, { planMap: f.memoizedProps.map }); return }
      if (f.sibling) todo.push(f.sibling)
      if (f.child) todo.push(f.child)
    }
    throw new Error('no map in the page')
  })
}
/** Once nothing more is loading or fading. */
const settled = (page: Page) => page.evaluate(() => new Promise<void>((done) => {
  const map = (window as never as { planMap: import('mapbox-gl').Map }).planMap
  const check = () => (map.loaded() && map.areTilesLoaded() ? setTimeout(done, 400) : map.once('idle', check))
  map.once('idle', check)
  map.triggerRepaint()
}))

/** The names drawn, by whether their middle is on the plan's ground. */
const names = (page: Page) => page.evaluate((layers): Names => {
  const map = (window as never as { planMap: import('mapbox-gl').Map }).planMap
  const ground = (map.getStyle().sources['kova-plan-clip'] as { data: GeoJSON.FeatureCollection<GeoJSON.Polygon> }).data.features.map((f) => f.geometry.coordinates[0])
  if (!ground.length) throw new Error('the plan covers no ground')
  const on = ([x, y]: number[]) => ground.some((r) => x > r[0][0] && x < r[2][0] && y > r[0][1] && y < r[2][1])
  const onPlan: string[] = [], around: Record<string, number> = {}
  for (const f of map.queryRenderedFeatures({ layers: layers.filter((id) => map.getLayer(id)) })) {
    const id = f.layer!.id
    around[id] = (around[id] ?? 0) + 1
    // A street's feature is all of the street; only a number has a place of its own.
    if (f.geometry.type === 'Point' && on(f.geometry.coordinates)) onPlan.push(`${id}: ${f.properties?.house_num ?? f.properties?.name}`)
  }
  const base = Object.fromEntries(['showRoadLabels', 'showPlaceLabels', 'showPointOfInterestLabels', 'showTransitLabels'].map((k) => [k, map.getConfigProperty('basemap', k)]))
  return { zoom: map.getZoom(), onPlan, around, base }
}, LAYERS)

/** How many of the map's pixels change, on the floor as drawn and off it, when `change` is made. */
async function repainted(page: Page, change: () => Promise<void>) {
  const shot = async () => { await settled(page); return (await page.locator('.mapboxgl-canvas').screenshot({ animations: 'disabled' })).toString('base64') }
  const before = await shot()
  await change()
  const after = await shot()
  return page.evaluate(async ([a, b]) => {
    const map = (window as never as { planMap: import('mapbox-gl').Map }).planMap
    const read = async (png: string) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, image.width, image.height)
    }
    const [x, y] = [await read(a), await read(b)], scale = x.width / map.getCanvas().clientWidth
    const mask = new OffscreenCanvas(x.width, x.height).getContext('2d')!
    for (const f of map.queryRenderedFeatures({ layers: ['indoor-fill'] })) {
      // Tracks run on under the streets for blocks, and those keep their names.
      if (f.properties?.kind === 'track') continue
      for (const [ring] of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : []) {
        mask.beginPath()
        for (const p of ring) { const q = map.project(p as [number, number]); mask.lineTo(q.x * scale, q.y * scale) }
        mask.fill()
      }
    }
    const floor = mask.getImageData(0, 0, x.width, x.height).data
    let on = 0, off = 0, size = 0
    for (let i = 0; i < x.data.length; i += 4) {
      if (floor[i + 3] > 250) size++
      if (Math.max(...[0, 1, 2].map((c) => Math.abs(x.data[i + c] - y.data[i + c]))) < 24) continue
      if (floor[i + 3] > 250) on++; else off++
    }
    return { on, off, size }
  }, [before, after])
}

test.describe.configure({ mode: 'parallel', timeout: 120_000 })
// Every project looks at the same 1200 by 800 map; at a phone's density it is seven times the pixels, drawn in software in CI.
test.use({ deviceScaleFactor: 1 })
for (const [what, latitude, longitude, zoom, floor, dark] of [
  ['Grand Central', 40.7527, -73.9772, 17.4, /Grand Central/, false],
  ['the Oculus at night', 40.7116, -74.011, 17.4, /Westfield/, true],
] as const) test.describe(what, () => {
  test.use({ colorScheme: dark ? 'dark' : 'light' })
  test('has no street name or house number across its plan, and keeps them around it', async ({ page }) => {
    await openPlan(page, { latitude, longitude, zoom }, floor)
    // The plan loads in two steps, its cells and then the venue's own file, and a number on ground that came with the
    // second ("35") takes a few frames to go. That it goes by itself is the last test's.
    let seen!: Names
    await expect(async () => { await settled(page); seen = await names(page); expect(seen.around['kova-plan-numbers']).toBeGreaterThan(3); expect(seen.onPlan).toEqual([]) }).toPass({ timeout: 30_000 })
    expect(seen.around['kova-plan-streets']).toBeGreaterThan(3)
    expect(seen.base).toEqual({ showRoadLabels: false, showPlaceLabels: false, showPointOfInterestLabels: false, showTransitLabels: false })

    // Taking our names away changes the streets around the plan and not one spot on it.
    const show = (visibility: 'none' | 'visible') => () => page.evaluate(([layers, v]) => {
      const map = (window as never as { planMap: import('mapbox-gl').Map }).planMap
      for (const id of layers as string[]) map.setLayoutProperty(id, 'visibility', v as 'none')
    }, [LAYERS, visibility] as const)
    const ours = await repainted(page, show('none'))
    // The same look finds the base map's own names there as soon as they are let back.
    const theirs = await repainted(page, () => page.evaluate(() => {
      const map = (window as never as { planMap: import('mapbox-gl').Map }).planMap
      for (const k of ['showRoadLabels', 'showPlaceLabels']) map.setConfigProperty('basemap', k, true)
    }))
    expect(ours.off).toBeGreaterThan(500)
    expect(ours.on).toBeLessThan(10)
    expect(ours.size).toBeGreaterThan(10_000)
    expect(theirs.on).toBeGreaterThan(150)
  })
})

// Mapbox places names before it reads the clip, so on a map nobody touches a number on ground that came last
// stayed on the plan ("35", beside the Oculus) until something else drew a frame.
test.describe('the Oculus, when more of its plan loads on a still map', () => {
  test.use({ colorScheme: 'dark' })
  test('loses the house numbers on the new ground', async ({ page }) => {
    // The last part of the plan the app loads by itself; the ground is this test's to change after that.
    const venue = page.waitForResponse('**/venues/oculus.json', { timeout: 60_000 })
    await openPlan(page, { latitude: 40.7116, longitude: -74.011, zoom: 17.4 }, /Westfield/)
    await (await venue).finished()
    await expect(async () => { await settled(page); const seen = await names(page); expect(seen.around['kova-plan-numbers']).toBeGreaterThan(3); expect(seen.onPlan).toEqual([]) }).toPass({ timeout: 30_000 })
    /** The numbers drawn on the plan's whole ground, just before the clip is given all of that ground, or none. */
    const ground = (some?: 'none' | 'all') => page.evaluate((some) => {
      const w = window as never as { planMap: import('mapbox-gl').Map; whole?: GeoJSON.FeatureCollection<GeoJSON.Polygon> }
      w.whole ??= (w.planMap.getStyle().sources['kova-plan-clip'] as { data: GeoJSON.FeatureCollection<GeoJSON.Polygon> }).data
      const drawn = w.planMap.queryRenderedFeatures({ layers: ['kova-plan-numbers'] }).filter((f) => {
        const [x, y] = (f.geometry as GeoJSON.Point).coordinates
        return w.whole!.features.some(({ geometry: { coordinates: [r] } }) => x > r[0][0] && x < r[2][0] && y > r[0][1] && y < r[2][1])
      }).length
      if (some) w.planMap.getSource<import('mapbox-gl').GeoJSONSource>('kova-plan-clip')!.setData(some === 'all' ? w.whole : { type: 'FeatureCollection', features: [] })
      return drawn
    }, some)
    expect(await ground('none')).toBe(0)
    await expect(async () => { await settled(page); expect(await ground()).toBeGreaterThan(3) }).toPass({ timeout: 20_000 })
    expect(await ground('all')).toBeGreaterThan(3)
    // `settled` would ask for the very frame this is about.
    await expect.poll(() => ground(), { timeout: 10_000 }).toBe(0)
  })
})
