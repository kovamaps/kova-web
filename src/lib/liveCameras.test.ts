import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { alongDrive, boxOf, decodeLive, feedsIn, frameURL, inBox, isNotice, liveOnSamples, keepFrame, lastFrame, nearest, parseSingaporePictures, viewsAt, type LiveCamera, type LiveIndex } from './liveCameras'
import { LIVE_FEEDS, feedOf, type FileFeed } from './liveFeeds'
import { SampleIndex, sampleRoute } from './roadCameras'

const camera = (id: string, lat: number, lon: number, feed: LiveCamera['feed'] = 'toronto'): LiveCamera => ({ id, feed, key: id, lat, lon, kind: 'trafficCamera', headings: [], imageUrl: 'https://x/' + id })
const file = (feed: string) => JSON.parse(readFileSync(`public/live-cameras/${feed}.json`, 'utf8')) as unknown

describe('the lists we publish', () => {
  const index = file('index') as LiveIndex
  const ids = Object.keys(LIVE_FEEDS) as FileFeed[]
  it('has one for every agency, and nothing else', () => expect(Object.keys(index.feeds).sort()).toEqual([...ids].sort()))
  it.each(ids)('%s: every row is read, once, inside its box, with a name and an https picture', (id) => {
    expect(existsSync(`public/live-cameras/${id}.json`)).toBe(true)
    const json = file(id) as { asOf: string; cameras: unknown[] }, cameras = decodeLive(id, json), f = index.feeds[id]!
    expect(cameras.length).toBe(json.cameras.length)
    expect(cameras.length).toBe(f.count)
    expect(json.asOf).toBe(f.asOf)
    expect(new Set(cameras.map((c) => c.id)).size).toBe(cameras.length)
    const [south, west, north, east] = f.box
    expect(cameras.filter((c) => !inBox(c, { south, west, north, east }))).toEqual([])
    expect(cameras.filter((c) => !c.name || !c.imageUrl!.startsWith('https://'))).toEqual([])
  })
  it('credits every agency with a licence to read', () => {
    for (const id of ids) { const f = feedOf(id); expect(f.by && f.licence && f.refresh >= 60).toBeTruthy(); expect(f.licenceUrl).toMatch(/^https:/); expect(f.url).toMatch(/^https:/) }
  })
})

describe('decodeLive', () => {
  it('reads a row', () => {
    expect(decodeLive('toronto', { cameras: [[4364312, -7938139, '8001', 'York St', 'Looking west']] })).toEqual([
      { id: 'toronto-8001', feed: 'toronto', key: '8001', lat: 43.64312, lon: -79.38139, kind: 'trafficCamera', headings: [], imageUrl: expect.stringMatching(/^https:\/\/opendata\.toronto\.ca\/.*loc8001\.jpg$/), name: 'York St', view: 'Looking west' },
    ])
  })
  it('leaves out a key that could lead elsewhere, and rows that are not cameras', () => {
    for (const key of ['../../x', '8001/../../evil', 'https://evil.example/a', '8001?x=', '', 8001, null]) expect(decodeLive('toronto', { cameras: [[4364312, -7938139, key, 'x']] })).toEqual([])
    expect(decodeLive('caltrans', { cameras: [[3400000, -11800000, '7/../../../etc', 'x'], [3400000, -11800000, '7/a/b', 'x']] })).toEqual([])
    expect(decodeLive('toronto', { cameras: [null, 'x', [], [43.6, -79.3, '8001', 'x'], [9999999, 0, '8001', 'x']] })).toEqual([])
    expect(decodeLive('toronto', null)).toEqual([])
    expect(decodeLive('toronto', { cameras: {} })).toEqual([])
  })
})

it('asks only for the agencies a view reaches, and no feed this build does not know', () => {
  const index = { feeds: { toronto: { count: 1, box: [43.5, -79.7, 43.9, -79.1], asOf: '' }, london: { count: 1, box: [51.2, -0.5, 51.7, 0.3], asOf: '' }, mars: { count: 1, box: [-90, -180, 90, 180], asOf: '' } } } as unknown as LiveIndex
  expect(feedsIn(index, { south: 43.6, west: -79.4, north: 43.7, east: -79.3 })).toEqual(['toronto'])
  expect(feedsIn(index, { south: 40, west: -75, north: 41, east: -74 })).toEqual([])
  expect(feedsIn(index, { south: 40, west: -80, north: 60, east: 10 })).toEqual(['toronto', 'london'])
})

describe('the few shown', () => {
  const seen = { south: 43, west: -80, north: 44, east: -79 }
  const line = Array.from({ length: 40 }, (_, i) => camera(`c${i}`, 43.5 + i * 0.001, -79.5))
  it('is the nearest dozen in view, nearest first', () => {
    const got = nearest([...line].reverse(), { lat: 43.5, lon: -79.5 }, seen)
    expect(got.map((s) => s.camera.id)).toEqual(line.slice(0, 12).map((c) => c.id))
  })
  it('never one out of view, however near', () => expect(nearest([camera('out', 42.9999, -79.5), camera('in', 43.9, -79.5)], { lat: 43, lon: -79.5 }, seen).map((s) => s.camera.id)).toEqual(['in']))
  it('counts one pole looking several ways once, and another agency\'s beside it separately', () => {
    const pole = [camera('a', 43.5, -79.5), camera('b', 43.5001, -79.5), camera('york', 43.5, -79.5, 'york'), camera('far', 43.51, -79.5)]
    expect(nearest(pole, { lat: 43.5, lon: -79.5 }, seen).map((s) => [s.camera.id, s.views])).toEqual([['a', 2], ['york', 1], ['far', 1]])
    expect(viewsAt(pole[1], pole).map((c) => c.id)).toEqual(['a', 'b'])
  })
  it('on a drive is those beside it, in the order it meets them', () => {
    const route = [[-79.5, 43.5], [-79.5, 43.55]]
    const index = new SampleIndex(sampleRoute(route))
    const on = liveOnSamples(index, [camera('end', 43.549, -79.5), camera('side', 43.52, -79.497), camera('start', 43.501, -79.5003)])
    expect(on.map((c) => c.id)).toEqual(['start', 'end'])
    expect(alongDrive(on).map((s) => s.camera.id)).toEqual(['start', 'end'])
    expect(boxOf(route)).toEqual({ south: 43.5, north: 43.55, west: -79.5, east: -79.5 })
  })
})

describe('isNotice', () => {
  const card = (share: number, [r, g, b]: number[]) => Array.from({ length: 768 }, (_, i) => (i < share * 768 ? [r, g, b, 255] : [(i * 37) % 256, (i * 91) % 256, (i * 53) % 256, 255])).flat()
  it('knows the cards agencies send', () => {
    for (const [share, colour] of [[0.6, [255, 255, 255]], [0.6, [255, 204, 0]], [0.86, [128, 128, 128]], [0.97, [0, 0, 0]]] as const) expect(isNotice(card(share, [...colour]))).toBe(true)
  })
  it('keeps a road at night and one behind a privacy mask', () => {
    expect(isNotice(card(0.72, [16, 16, 16]))).toBe(false)
    expect(isNotice(card(0.67, [73, 73, 75]))).toBe(false)
    expect(isNotice(card(0.85, [1, 1, 1]))).toBe(false)
    expect(isNotice([])).toBe(false)
  })
})

it('takes Singapore\'s pictures only from its own server', () => {
  const urls = parseSingaporePictures({ items: [{ cameras: [{ camera_id: '1001', image: 'https://images.data.gov.sg/a.jpg' }, { camera_id: '1002', image: 'https://evil.example/a.jpg' }, {}] }] })
  expect([...urls]).toEqual([['1001', 'https://images.data.gov.sg/a.jpg']])
  expect(parseSingaporePictures(null).size).toBe(0)
})
it('keeps each camera\'s last picture through a dropped one, and not more than it may', () => {
  expect(lastFrame('a')).toBeUndefined()
  keepFrame('a', 'one', 1)
  keepFrame('a', null, 2)
  expect(lastFrame('a')).toMatchObject({ src: 'one', failed: true, at: 2 })
  for (let i = 0; i < 60; i++) keepFrame(`n${i}`, 'x', 3)
  expect(lastFrame('a')).toBeUndefined()
  expect(lastFrame('n59')).toBeDefined()
})
it('asks for a fresh frame', () => expect(frameURL('https://x.example/a.jpg', 5)).toBe('https://x.example/a.jpg?t=5'))
