import { describe, expect, it } from 'vitest'
import { imageStart, ordered, parseAustin, parseBC, parseCSV, parseCalgary, parseCaltrans, parseFinland, parseHongKong, parseIowa, parseKentucky, parseLondon, parseSingapore, parseToronto, parseYork, summary, titled, withPictures, type Probe } from './liveCameraBuild'
import type { LiveRow } from './liveCameras'

describe('each agency\'s list', () => {
  const url = 'https://cwwp2.dot.ca.gov/data/d7/cctv/image/tvb44/tvb44.jpg'
  const caltrans = (over: object = {}, currentImageURL = url) => parseCaltrans({ data: [{ cctv: { location: { locationName: 'TVB44 -- I-10 : Vermont', latitude: '34.05', longitude: '-118.29' }, inService: 'true', imageData: { static: { currentImageURL } }, ...over } }] })
  it('Caltrans', () => {
    expect(caltrans()).toEqual([[3405000, -11829000, '7/tvb44', 'I-10: Vermont']])
    expect(caltrans({ location: { locationName: 'I-110 : (91) S/O Rte 5', latitude: '34.05', longitude: '-118.29' } })[0][3]).toBe('I-110: south of Rte 5')
    expect(caltrans({ location: { locationName: 'FRE-41-AT SHAW AVE', latitude: '36.8', longitude: '-119.8' } })[0][3]).toBe('Route 41: at Shaw Ave')
    expect(caltrans({ location: { locationName: 'T263E -- SR-123 : N/O STANFORD AV', latitude: '37.8', longitude: '-122.3' } })[0][3]).toBe('SR-123: north of Stanford Av')
    expect(['(C 086 )I-15 : A St', ': WB 8: Imperial T', 'DN-101 : 5th & L'].map((locationName) => caltrans({ location: { locationName, latitude: '34.05', longitude: '-118.29' } })[0][3])).toEqual(['I-15: A St', 'WB 8: Imperial T', 'US-101: 5th & L'])
    expect(caltrans({ location: { locationName: 'I-125 : NB_JSO_JAMACHA_RD', latitude: '32.7', longitude: '-117' } })[0][3]).toBe('I-125: NB just south of Jamacha Rd')
    expect(titled('I5-SR89 AT 4TH ST')).toBe('I5-SR89 at 4th St')
    expect(caltrans({ inService: 'false' })).toEqual([])
    expect(caltrans({}, 'https://evil.example/data/d7/cctv/image/a/a.jpg')).toEqual([])
    expect(caltrans({ location: { locationName: 'x', latitude: '0', longitude: '0' } })).toEqual([])
  })
  it('Austin', () => {
    const c = { camera_status: 'TURNED_ON', screenshot_address: 'https://cctv.austinmobility.io/image/23.jpg', location: { coordinates: [-97.74, 30.27] }, location_name: ' CONGRESS AVE / 6TH ST ' }
    expect(parseAustin([c, { ...c, camera_status: 'REMOVED' }])).toEqual([[3027000, -9774000, '23', 'Congress Ave & 6th St']])
  })
  it('Iowa, without its rest areas and weather stations', () => {
    const c = { ImageURL: 'https://atmsqf.iowadot.gov/snapshots/Public/DesMoines/DMTV01.jpg', Type: 'Iowa DOT', Desc_: 'DM - I-235 @ MM 5', latitude: 41.59, longitude: -93.62 }
    const got = parseIowa({ features: [{ attributes: c }, { attributes: { ...c, Type: 'RWIS' } }] })
    expect(got).toHaveLength(1)
    expect(got[0][3]).toBe('I-235 at mile 5')
  })
  it('Kentucky, without Indiana\'s', () => {
    const c = { status: 'Online', snapshot: 'http://www.trimarc.org/images/milestone/CCTV_05_64_0001.jpg', latitude: 38.25, longitude: -85.75, description: 'I-64 at  3rd St' }
    expect(parseKentucky({ features: [{ attributes: c }, { attributes: { ...c, snapshot: 'https://public.carsprogram.org/x.jpg' } }, { attributes: { ...c, status: 'Offline' } }] })).toEqual([[3825000, -8575000, 'CCTV_05_64_0001', 'I-64 at 3rd St']])
  })
  it('Toronto and York', () => {
    expect(parseToronto({ features: [{ properties: { REC_ID: 8001, MAINROAD: 'YORK ST', CROSSROAD: 'BREMNER BLVD' }, geometry: { coordinates: [[-79.38, 43.64]] } }] })).toEqual([[4364000, -7938000, '8001', 'York St & Bremner Blvd']])
    expect(parseYork({ features: [{ attributes: { photo: 'https://x/loc12.jpg', cameralocation: 'Hwy 7 & Bayview' }, geometry: { x: -79.4, y: 43.8 } }] })).toEqual([[4380000, -7940000, '12', 'Hwy 7 & Bayview']])
  })
  it('Calgary', () => expect(parseCalgary([{ point: { coordinates: [-114.06, 51.04] }, camera_url: { url: 'http://trafficcam.calgary.ca/loc44.jpg' }, camera_location: 'Macleod Tr / 12 Av' }])).toEqual([[5104000, -11406000, '44', 'Macleod Tr & 12 Av']]))
  it('British Columbia, without the ones others provide', () => {
    const csv = '\uFEFFid,latitude,longitude,caption,orientation,credit\r\n5,49.3,-123.1,"Hwy 1 at ""The Cut"", looking west.",W,\r\n6,49.3,-123.1,Ferry,W,Provided by someone\r\n'
    expect(parseBC(csv)).toEqual([[4930000, -12310000, '5', 'Hwy 1 at "The Cut"', 'Looking west']])
    expect(parseCSV('a,"b\nc"\n')).toEqual([['a', 'b\nc']])
  })
  it('London, those in service', () => {
    const c = (available: string) => ({ lat: 51.5, lon: -0.1, commonName: 'Strand', additionalProperties: [{ key: 'available', value: available }, { key: 'imageUrl', value: 'https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/00001.06590.jpg' }] })
    expect(parseLondon([c('true'), c('false')])).toEqual([[5150000, -10000, '00001.06590', 'Strand']])
  })
  it('Hong Kong', () => expect(parseHongKong('<image-list><image><key>H429F</key><description>Aberdeen Praya Road &amp; X - Eastbound [H429F]</description><latitude>22.25</latitude><longitude>114.15</longitude><url>https://tdcctv.data.one.gov.hk/H429F.JPG</url></image></image-list>')).toEqual([[2225000, 11415000, 'H429F', 'Aberdeen Praya Road & X', 'Eastbound']]))
  it('Singapore and Finland', () => {
    expect(parseSingapore({ items: [{ cameras: [{ camera_id: '1001', location: { latitude: 1.3, longitude: 103.9 } }] }] })).toEqual([[130000, 10390000, '1001', 'Camera 1001']])
    const f = (collectionStatus: string) => ({ properties: { name: 'vt4_Oulu_Linnanmaa', collectionStatus, presets: [{ id: 'C0150200', inCollection: false }, { id: 'C0150201', inCollection: true }] }, geometry: { coordinates: [25.5, 65] } })
    expect(parseFinland({ features: [f('GATHERING'), f('REMOVED_TEMPORARILY')] })).toEqual([[6500000, 2550000, 'C0150201', 'Main road 4, Oulu Linnanmaa']])
  })
  it('an answer that is no list has no cameras', () => {
    for (const parse of [parseCaltrans, parseAustin, parseIowa, parseKentucky, parseToronto, parseYork, parseCalgary, parseLondon, parseSingapore, parseFinland]) for (const junk of [null, {}, [], 'x', { features: [{}] }, [{}], { data: [{}] }, { items: [] }]) expect(parse(junk)).toEqual([])
  })
})

it('names in capitals are set as names, mixed case left alone', () => {
  expect(titled('BEN WHITE BLVD AT US 183')).toBe('Ben White Blvd at US 183')
  expect(titled('DESSAU RD & BRAKER LN (Shropshire)')).toBe('Dessau Rd & Braker Ln (Shropshire)')
  expect(titled('BURNET RD (IBM DRIVEWAY)')).toBe('Burnet Rd (Ibm Driveway)')
  expect(titled('de la Rue St')).toBe('de la Rue St')
})

describe('pictures', () => {
  const jpeg = (fill: number, n = 2100) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xda, 0, 3, 9, ...Array<number>(n).fill(fill)])
  it('finds where image data begins', () => {
    expect(imageStart(jpeg(7), 4)).toBe('07070707')
    expect(imageStart(jpeg(7, 10))).toBeNull()
    expect(imageStart(new TextEncoder().encode('<html>not here</html>'))).toBeNull()
  })
  it('drops dead ones and a card three cameras share, not two alike', () => {
    const rows: LiveRow[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((k) => [0, 0, k, k])
    const probes = new Map<string, Probe>([['a', { start: '1' }], ['b', { start: '1' }], ['c', { start: '1' }], ['d', { start: '2' }], ['e', { start: '2' }], ['f', { bad: '404' }]])
    const { live, dropped } = withPictures(rows, probes)
    expect(live.map((r) => r[2])).toEqual(['d', 'e'])
    expect(dropped).toEqual({ 'no-picture card': 3, 404: 1, 'not asked': 1 })
  })
  it('keeps one row per picture, in a steady order, and its box', () => {
    const rows = ordered([[200000, 300000, 'b', 'b'], [100000, 400000, 'a', 'old'], [100000, 400000, 'a', 'new']])
    expect(rows.map((r) => r[3])).toEqual(['new', 'b'])
    expect(summary(rows, '2027-01-01')).toEqual({ count: 2, asOf: '2027-01-01', box: [1, 3, 2, 4] })
  })
})
