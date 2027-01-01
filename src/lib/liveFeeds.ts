// The agencies whose live traffic cameras Kova shows, and what each asks to be said beside its pictures.
// docs/traffic-cameras.md has the terms read for each, and the feeds turned down.
//
// Where each camera stands is in public/live-cameras/, built by scripts/build-live-cameras.ts. Pictures are
// loaded straight from the agency by the browser, only once somebody asks to see them. Their addresses are
// made here from a short key, so a file can never point a picture anywhere else.

export interface LiveFeed {
  /** Who runs the cameras, as a card names them. */
  by: string
  /** The dataset, and where it is. */
  title: string
  url: string
  licence: string
  licenceUrl: string
  /** A sentence the licence asks for word for word. */
  credit?: string
  /** Seconds between loads while a picture is open: no more often than the agency makes a new one. */
  refresh: number
  /** How often a new picture comes, in words. */
  every: string
  /** Its server lets a page read the picture's pixels, so a "no picture" notice can be told from a picture. */
  readable?: boolean
  /** What a key looks like. Anything else is left out. */
  key: RegExp
  picture: (key: string) => string
}

const PUBLIC_DOMAIN = 'Public domain'

export const LIVE_FEEDS = {
  caltrans: {
    by: 'Caltrans', title: 'Caltrans cameras (CWWP2)', url: 'https://cwwp2.dot.ca.gov/documentation/cctv/cctv.htm', licence: PUBLIC_DOMAIN, licenceUrl: 'https://dot.ca.gov/conditions-of-use',
    refresh: 60, every: 'every 1 to 15 minutes', readable: true,
    key: /^\d{1,2}\/[\w-]+$/, picture: (k) => { const [d, name] = k.split('/'); return `https://cwwp2.dot.ca.gov/data/d${d}/cctv/image/${name}/${name}.jpg` },
  },
  austin: {
    by: 'City of Austin', title: 'Traffic Cameras', url: 'https://data.austintexas.gov/d/b4k4-adkb', licence: PUBLIC_DOMAIN, licenceUrl: 'https://data.austintexas.gov/stories/s/ranj-cccq',
    refresh: 60, every: 'every few minutes', key: /^\d+$/, picture: (k) => `https://cctv.austinmobility.io/image/${k}.jpg`,
  },
  iowa: {
    by: 'Iowa DOT', title: 'Traffic Cameras', url: 'https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5', licence: 'CC0 1.0', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    refresh: 60, every: 'every minute or so', key: /^[A-Za-z]+\/[\w-]+\.jpe?g$/, picture: (k) => `https://atmsqf.iowadot.gov/snapshots/Public/${k}`,
  },
  kentucky: {
    by: 'Kentucky Transportation Cabinet', title: 'Traffic Cameras', url: 'https://www.arcgis.com/home/item.html?id=54ca2c585b1b4b4dab1e5024f9b9e532', licence: 'CC0 1.0', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    refresh: 60, every: 'every 2 minutes', key: /^[\w-]+$/, picture: (k) => `https://www.trimarc.org/images/milestone/${k}.jpg`,
  },
  toronto: {
    by: 'City of Toronto', title: 'Traffic Cameras', url: 'https://open.toronto.ca/dataset/traffic-cameras/', licence: 'Open Government Licence – Toronto', licenceUrl: 'https://open.toronto.ca/open-data-license/',
    credit: 'Contains information licensed under the Open Government Licence – Toronto.',
    refresh: 60, every: 'every 1 to 3 minutes', key: /^\d+$/, picture: (k) => `https://opendata.toronto.ca/transportation/tmc/rescucameraimages/CameraImages/loc${k}.jpg`,
  },
  york: {
    by: 'York Region', title: 'Traffic Camera', url: 'https://www.arcgis.com/home/item.html?id=a30c307c24524130845a7c6095e58997', licence: 'York Region Open Data Licence', licenceUrl: 'https://www.arcgis.com/sharing/rest/content/items/78cc02388af248c0b7a30eda6adfade0/data',
    credit: "Contains public sector information made available under The Regional Municipality of York's Open Data Licence.",
    refresh: 60, every: 'every minute or so', key: /^\d+$/, picture: (k) => `https://ww5.yorkmaps.ca/webtrafficimages/loc${k}.jpg`,
  },
  calgary: {
    by: 'City of Calgary', title: 'Traffic Cameras', url: 'https://data.calgary.ca/d/k7p9-kppz', licence: 'Open Government Licence – City of Calgary', licenceUrl: 'https://data.calgary.ca/stories/s/Open-Calgary-Terms-of-Use/u45n-7awa',
    credit: 'Contains information licensed under the Open Government Licence – City of Calgary.',
    refresh: 60, every: 'every minute or so', key: /^\d+$/, picture: (k) => `https://trafficcam.calgary.ca/loc${k}.jpg`,
  },
  bc: {
    by: 'DriveBC', title: 'BC HighwayCams', url: 'https://catalogue.data.gov.bc.ca/dataset/bc-highwaycams', licence: 'Open Government Licence – British Columbia', licenceUrl: 'https://www2.gov.bc.ca/gov/content/data/policy-standards/open-data/open-government-licence-bc',
    credit: 'Contains information licensed under the Open Government Licence – British Columbia.',
    refresh: 120, every: 'every 2 to 15 minutes', readable: true, key: /^\d+$/, picture: (k) => `https://www.drivebc.ca/images/${k}.jpg`,
  },
  london: {
    by: 'Transport for London', title: 'JamCams', url: 'https://tfl.gov.uk/info-for/open-data-users/', licence: 'TfL Transport Data Service terms', licenceUrl: 'https://tfl.gov.uk/corporate/terms-and-conditions/transport-data-service',
    credit: 'Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights [2019].',
    refresh: 60, every: 'every few minutes', readable: true, key: /^\d+\.\d+$/, picture: (k) => `https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/${k}.jpg`,
  },
  hongkong: {
    by: 'Transport Department, Hong Kong', title: 'Traffic Snapshot Images', url: 'https://data.gov.hk/en-data/dataset/hk-td-tis_2-traffic-snapshot-images', licence: 'DATA.GOV.HK terms', licenceUrl: 'https://data.gov.hk/en/terms-and-conditions',
    credit: 'From the Transport Department through DATA.GOV.HK. The Government of the Hong Kong Special Administrative Region owns the intellectual property rights.',
    refresh: 60, every: 'every 1 to 2 minutes', readable: true, key: /^[A-Z0-9]+$/, picture: (k) => `https://tdcctv.data.one.gov.hk/${k}.JPG`,
  },
  singapore: {
    by: 'Land Transport Authority, Singapore', title: 'Traffic Images', url: 'https://data.gov.sg/datasets/d_6cdb6b405b25aaaacbaf7689bcc6fae0/view', licence: 'Singapore Open Data Licence 1.0', licenceUrl: 'https://data.gov.sg/open-data-licence',
    credit: 'Contains information from Traffic Images, read now from data.gov.sg, made available under the terms of the Singapore Open Data Licence version 1.0.',
    // Every picture has a new address, which the API gives (singaporePicture in liveCameras.ts).
    refresh: 60, every: 'every 1 to 5 minutes', key: /^\d+$/, picture: () => 'https://api.data.gov.sg/v1/transport/traffic-images',
  },
  finland: {
    by: 'Fintraffic', title: 'Digitraffic road weather cameras', url: 'https://www.digitraffic.fi/en/road-traffic/', licence: 'CC BY 4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
    credit: 'Source: Fintraffic / digitraffic.fi, license CC 4.0 BY. Kova modified the names.',
    refresh: 120, every: 'about every 10 minutes', readable: true, key: /^C\d{7}$/, picture: (k) => `https://weathercam.digitraffic.fi/${k}.jpg`,
  },
} as const satisfies Record<string, LiveFeed>

export type FileFeed = keyof typeof LIVE_FEEDS
/** New York's list comes through our `google` function instead of a file. */
export type FeedId = FileFeed | 'nyc'

const NYC: LiveFeed = {
  by: 'NYC DOT', title: 'Traffic cameras', url: 'https://webcams.nyctmc.org/', licence: 'NYC DOT', licenceUrl: 'https://webcams.nyctmc.org/',
  refresh: 4, every: 'every few seconds', key: /./, picture: (k) => k,
}
export const feedOf = (id: FeedId | undefined): LiveFeed => (id && id !== 'nyc' ? LIVE_FEEDS[id] : NYC)
