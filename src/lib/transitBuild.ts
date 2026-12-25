// Turns OpenStreetMap's route relations for one city into the lines and stations of
// public/transit/<city>.json. Used only by scripts/build-transit.ts; kept here so it is tested.
//
// A route in OpenStreetMap is every track of every variant in both directions. On a map that is one
// line per colour: tracks beside one already drawn in that colour are left out, and where several
// colours share a corridor each gets its place in it (`rank` of `of`), so they lie side by side.
import type { OverpassElement } from './roadCameras'
import type { TransitCity, TransitMode } from './transitCities'

export interface RouteElement extends OverpassElement { geometry?: ({ lat: number; lon: number } | null)[] }
type XY = [number, number]
interface Route { mode: TransitMode; ref: string; colour: string; whose: ColourSource; network: string; chains: XY[][]; stops: { name: string; at: XY; group?: string }[] }

const MODES: Record<string, TransitMode> = { subway: 'metro', light_rail: 'light_rail', monorail: 'monorail', tram: 'tram', train: 'rail', ferry: 'ferry' }
/** For a line nobody has given a colour. */
export const PLAIN: Record<TransitMode, string> = { metro: '#4a6fa5', light_rail: '#3c8d7d', monorail: '#3c8d7d', tram: '#7a8b3a', rail: '#6b7a90', ferry: '#2f7fb8' }

/** Colours the operators publish, where OpenStreetMap has none or an old one. MTA: data.ny.gov
 *  3uhz-sej2 (read December 24, 2026). PATH and Newark: the same lines' tagged variants. */
export const OFFICIAL: Record<string, Record<string, string>> = {
  'NYC Subway': { A: '#0062CF', C: '#0062CF', E: '#0062CF', B: '#EB6800', D: '#EB6800', F: '#EB6800', FX: '#EB6800', M: '#EB6800', G: '#799534', J: '#8E5C33', Z: '#8E5C33', L: '#7C858C', N: '#F6BC26', Q: '#F6BC26', R: '#F6BC26', W: '#F6BC26', S: '#7C858C', SF: '#7C858C', SR: '#7C858C', 1: '#D82233', 2: '#D82233', 3: '#D82233', 4: '#009952', 5: '#009952', 6: '#009952', '6X': '#009952', 7: '#9A38A1', '7X': '#9A38A1' },
  LIRR: { Babylon: '#00985F', 'Belmont Park': '#60269E', 'City Terminal Zone': '#4D5357', 'Far Rockaway': '#6E3219', Hempstead: '#CE8E00', 'Long Beach': '#FF6319', Montauk: '#00B2A9', 'Oyster Bay': '#00AF3F', 'Port Jefferson': '#006EC7', 'Port Washington': '#C60C30', Ronkonkoma: '#A626AA', 'West Hempstead': '#00A1DE' },
  'Metro-North Railroad': { Harlem: '#0039A6', Hudson: '#009B3A', 'New Haven': '#E00034' },
  PATH: { 'JSQ–33 via HOB': '#fdb827' },
  // METRO's GTFS (routes.txt, December 2026).
  Metro: { Red: '#EF0000', Green: '#3E7E00', Purple: '#40007E' },
  // NJ Transit's, Virginia Railway Express's and the TTC's GTFS; GO Transit's own LW badge.
  'NJ Transit': { Meadowlands: '#C1AA72' },
  'Virginia Railway Express': { Manassas: '#6496FF', Fredericksburg: '#FF0000' },
  TTC: Object.fromEntries([...['501', '503', '504', '504A', '504B', '505', '506', '507', '508', '509', '510', '510A', '510B', '510C', '511', '512'].map((r) => [r, '#ED1C24']), ...['301', '304', '305', '306', '310', '312'].map((r) => [r, '#0054A6'])]),
  'GO Transit': { LW: '#98002E' },
  // The timetable's grey, darkened to be seen on a map.
  Caltrain: { '1XX': '#8E9296' },
  'Newark Light Rail': { 7: '#3096C2', NLR: '#3096C2' },
  // Read December 24, 2026: OC Transpo's GTFS, New Orleans' RTA's, and Prague's (PID's), where OpenStreetMap
  // has these lines without a colour.
  RTA: { 12: '#006737', 46: '#C146C1', 47: '#C32F3D', 48: '#87CB25', 49: '#0174F3' },
  'O-Train': { 1: '#D30F1D', 2: '#508128', 4: '#0980A5' },
  'Hudson–Bergen Light Rail': { HBLR: '#00AEEF' },
  // TransLink's GTFS, over the brown mappers gave it.
  Translink: { SeaBus: '#746661' },
  // The legend of GVB's own rail map of August 31, 2026 (docs/TRANSIT.md has the address), read from the
  // drawing's own colours. GVB's GTFS has none, and mappers have coloured only some of its trams, by corridor.
  'Stadsvervoer Amsterdam': { 1: '#E94F2D', 2: '#3AAA35', 4: '#ED6EA7', 5: '#7C6EB0', 6: '#E30613', 7: '#F39872', 12: '#A69DCD', 13: '#AFCA0B', 14: '#E71984', 17: '#86BC25', 19: '#ED6942', 24: '#00853E', 25: '#E30613', 26: '#6859A2', 27: '#00A295', 29: '#ED6942' },
}
/** NY Waterway's GTFS, whose route numbers OpenStreetMap doesn't have, by the piers in its refs. One is
 *  mapped without its network. */
const FERRY_REF: Record<string, string> = {
  'PI-M': '#4FBFA5', 'PI-H14-BPC-11': '#9A4597', 'HT-11': '#7D004E', 'HT-BPC': '#F47D38', 'LH-H14-M': '#EB859C', 'PH-HT-M': '#FF0000', 'E-PI-M': '#F9AA8F', 'PH-BPC': '#00B2E6', 'MB-PH-11': '#85C557',
}
/** Whose word a line's colour is, written beside each in the files. `plain` is nobody's: ours, by kind. */
export const COLOUR_SOURCES = ['operator', 'gtfs', 'community', 'openstreetmap', 'wikipedia', 'wikidata', 'plain'] as const
export type ColourSource = (typeof COLOUR_SOURCES)[number]
/** Lines known only by name or company, first match wins: [mode, network or operator, name, colour, whose].
 *  `gtfs` is the operator's own feed, all read again on December 24, 2026. The rest are nobody's word but
 *  Wikipedia's (its Module:Adjacent stations/...) or Wikidata's, so they come after any colour
 *  OpenStreetMap has. MARTA's GTFS does colour its streetcar, #0000FF now and #FF00FF before, beside a
 *  Blue Line: a placeholder, and not used. Toronto's ferries had a blue only a Wikipedia editor chose. */
export const KNOWN: [mode: TransitMode, who: RegExp, name: RegExp, colour: string, source: ColourSource][] = [
  ['ferry', /San Francisco Bay Ferry/, /Shuttle/, '#FFD400', 'gtfs'],
  ['ferry', /San Francisco Bay Ferry/, /Richmond/, '#004576', 'gtfs'],
  ['ferry', /San Francisco Bay Ferry/, /Harbor Bay/, '#C74A5D', 'gtfs'],
  ['ferry', /San Francisco Bay Ferry/, /South San Francisco/, '#851F83', 'gtfs'],
  ['ferry', /San Francisco Bay Ferry/, /Vallejo/, '#008C99', 'gtfs'],
  ['ferry', /San Francisco Bay Ferry/, /Seaplane/, '#DF7A1C', 'gtfs'],
  ['ferry', /San Francisco Bay Ferry/, /Oakland|Alameda/, '#4FAB47', 'gtfs'],
  ['ferry', /^Staten Island Ferry/, /./, '#FF8330', 'gtfs'],
  ['ferry', /^Seastreak/i, /^/, '#013067', 'gtfs'],
  ['ferry', /^King County Metro/, /973|West Seattle/, '#4298CC', 'gtfs'],
  ['ferry', /^King County Metro/, /975|Vashon/, '#32CD32', 'gtfs'],
  ['ferry', /^Aquabus/, /^/, '#995AA4', 'gtfs'],
  ['ferry', /^MBTA|Massachusetts Bay Trans/, /^/, '#008EAA', 'gtfs'],
  ['ferry', /^Chicago Water Taxi/, /^/, '#E9F602', 'gtfs'],
  ['ferry', /^TransLink$|Coast Mountain/, /SeaBus/i, '#746661', 'gtfs'],
  ['ferry', /^Movia/, /^/, '#1A4F6C', 'gtfs'],
  ['ferry', /^BKK|Budapesti Közlekedési/, /^/, '#D0033F', 'gtfs'],
  ['ferry', /Transtejo|Soflusa|^TTSL/i, /Montijo/i, '#E6126C', 'gtfs'],
  ['ferry', /Transtejo|Soflusa|^TTSL/i, /Seixal/i, '#009A9E', 'gtfs'],
  ['ferry', /Transtejo|Soflusa|^TTSL/i, /Cacilhas/i, '#FAB900', 'gtfs'],
  ['ferry', /Transtejo|Soflusa|^TTSL/i, /Barreiro/i, '#5185C4', 'gtfs'],
  ['ferry', /Transtejo|Soflusa|^TTSL/i, /Trafaria|Porto Brandão/i, '#ED7402', 'gtfs'],
  ['ferry', /River Services|Woolwich/, /Woolwich/, '#B3304A', 'wikidata'],
  // The state's colour for ferries as a mode; Sydney's F1 to F10 have their own in OpenStreetMap.
  ['ferry', /^Transport for New South Wales/, /^/, '#5AB031', 'wikipedia'],
  // The legend of ATM's own network map (Carta ATM, November 2025), which draws all 17 trams in one blue.
  ['tram', /^STIBM|Azienda Trasporti Milanesi|^ATM$/, /^/, '#00ABE4', 'operator'],
  // The light blue of the streetcar on MARTA's own Rail Map (November 2025, itsmarta.com), read off the
  // picture.
  ['tram', /^MARTA/, /^/, '#6ABBCC', 'operator'],
  // Networks whose own feeds have one colour for every tram.
  ['tram', /^Pražská integrovaná doprava|^PID$/, /^/, '#7A0603', 'gtfs'],
  ['ferry', /^Pražská integrovaná doprava|^PID$/, /^/, '#00B3CB', 'gtfs'],
  // The tram green of HSL's own map style (github.com/HSLdevcom/hsl-map-style, style.json).
  ['tram', /^HSL$/, /^/, '#00985F', 'operator'],
  // ZTM publishes no colours that can be read. A volunteer's GTFS of Warsaw (mkuran.pl), made from ZTM's timetables, has
  // every tram in this red.
  ['tram', /^ZTM Warszawa/, /^/, '#B60000', 'community'],
  // The legend of RTA's own Dubai Rail Network map (September 25, 2026, rta.ae), read off the picture.
  ['tram', /دبي|Dubai|^RTA$/, /^/, '#E36A2A', 'operator'],
  ['monorail', /^/, /Palm (Jumeirah )?Monorail/i, '#0068A5', 'operator'],
  ['rail', /^MBTA|^Keolis Commuter/, /^/, '#80276C', 'gtfs'],
  ['rail', /^SEPTA/, /^/, '#4F758B', 'gtfs'],
  ['rail', /Thameslink|^National Rail/, /Thameslink/, '#FF5AA4', 'wikipedia'],
  ['rail', /Marmaray/, /^/, '#5A5F5C', 'wikidata'],
  ['rail', /Iarnród|Irish Rail|^DART$/, /DART/, '#00BB00', 'wikipedia'],
  ['rail', /Iarnród|Irish Rail|^Commuter$/, /^/, '#00A550', 'wikipedia'],
  // Trains with no line colour of their own wear their railway's.
  ['rail', /^East Japan Railway|^東日本旅客鉄道|^JR成田/, /^/, '#0A8C0D', 'wikipedia'],
  ['rail', /^West Japan Railway|^西日本旅客鉄道|^アーバンネットワーク/, /^/, '#0068B7', 'wikipedia'],
  ['rail', /^Central Japan Railway|^JR Central|^東海旅客鉄道|^JR ?東海/, /^/, '#EE6D00', 'wikipedia'],
  ['rail', /^Hanshin|^阪神/, /^/, '#1F64B1', 'wikipedia'],
  ['rail', /^Keikyu|^京急|^京浜急行/i, /^/, '#00BFFF', 'wikipedia'],
  ['rail', /^Kintetsu|^近鉄|^近畿日本鉄道/, /^/, '#0068B7', 'wikipedia'],
  ['rail', /^Odakyu|^小田急/, /^/, '#0583C8', 'wikipedia'],
  ['rail', /^Keisei|^京成/, /^/, '#011A68', 'wikipedia'],
  ['rail', /^相模鉄道|^Sotetsu/, /^/, '#0F0536', 'wikipedia'],
  ['rail', /^Tokyu|^東急/, /Shin-?yokohama|新横浜/i, '#890D84', 'wikipedia'],
]
/** Cities whose operator's own map settles the colour of every line of a mode: there its word in `KNOWN` goes
 *  over any colour mapped on a route. By city, as others share its initials: Barcelona's ATM is no Milan tram. */
const SETTLED: Record<string, TransitMode> = { milan: 'tram' }
/** Cities where one company runs every line of a mode, as `OFFICIAL` has it: a line mapped there without a network
 *  is its. New Orleans' 46 and 49 are, and its GTFS has both. */
const ONLY_COMPANY: Record<string, [mode: TransitMode, network: string]> = { neworleans: ['tram', 'RTA'] }
/** For a line OpenStreetMap has no colour for, its company's: by network, or by operator on Britain's
 *  National Rail. Seattle's is King County Metro's GTFS; the British ones are those of Wikipedia's line
 *  diagrams. Companies that publish none keep the plain colour. */
const COMPANY: Record<string, string> = {
  'Seattle Streetcar': '#F47836', Southeastern: '#389CFF', 'South Eastern': '#389CFF', 'South Western Railway': '#24398C', 'Greater Anglia': '#D70428', Southern: '#8CC63E', GWR: '#0A493E', 'Great Western Railway': '#0A493E', 'Chiltern Railways': '#00BFFF',
}
/** Heathrow Express has no network or operator, only this. */
const BY_REF: Record<string, string> = { HX: '#532E63' }
/** Night trams the mappers haven't marked as such: PID's GTFS says 91 to 99 run only then. Like the
 *  buses', they are left out, as they repeat the day's streets. */
const NIGHT_ONLY: Record<string, RegExp> = { 'Pražská integrovaná doprava': /^9\d$/ }
/** Mapped as routes, but not open: Singapore's Jurong Region Line. */
const NOT_OPEN = new Set(['JRL'])
/** Others say so only in their name, like Santiago's "Tren Santiago-Batuco (proyectado)". */
const PLANNED = /en construcci[oó]n|proyectad|propuest|\bproposed\b|\bconstruction\b/i
/** Express services wear their local's letter. */
const SHOWN_AS: Record<string, string> = { '6X': '6', '7X': '7', FX: 'F', SF: 'S', SR: 'S' }
/** Trains that call once or twice in a city and leave: not its transit. */
const INTERCITY = /amtrak|acela|\bice\b|intercity|\btgv\b|thalys|eurostar|flixtrain|nightjet|shinkansen|新幹線|lner|avanti|crosscountry|via rail|\bave\b|alvia|media distancia|rajdhani|shatabdi|duronto|gatimaan|superfast|frecciarossa|railjet|eurocity|r[ée]giojet|intercité|\bICN\b|\bEx\d|^České dráhy|\bIC-?\d+|^IC |railroad museum|great southern|KTM ETS|chillán|\bXPT\b|^NSW TrainLink .*\b62[1-4]\b|sierra northern|yukon and pacific|サンダーバード|はまかぜ|のぞみ|なすの|nasuno|ちちぶ|踊り子|日光列車|はやて|とき:|かがやき|あずさ|さざなみ|しおさい|きぬがわ|london north eastern|\bHSR\b|\bKTX\b/i
const EACH_TRAIN = /^(Taiwan Railway|State Railway of Thailand|การรถไฟแห่งประเทศไทย|Bangkok Connex)/
/** Ships to another country or for days at sea, and sightseeing cruises. Hong Kong's to Macau and up the
 *  Pearl River, and those between the cities there, pass through its box and are not its transit. */
const NOT_A_FERRY = /^e-road|dfds|irish ferries|stena line|viking line|silja|finnlines|tallink|eckerö|color ?line|oslo - kiel|sightseeing|yacht charter|pražské benátky|grimaldi|bale[aà]ria|trasmed|twin city liner|victoria clipper|clipper vacations|pelni|小笠原海運|東海汽船|strömma|canal (tour|cruise)|turbojet|cotai|macau|澳[門门]|珠海|zhuhai|中山(港|客[运運])|zhongshan|鶴山|heshan|[東东]莞|dongguan|珠江船務|[廣广]州|guangzhou|深圳|shenzhen|蛇口|[順顺]德|shunde|barcelona - (palma|maó|maò|eivissa|alcúdia|ciutadella)|オーシャン東九|disneysea/i
/** Oslo's stretches of track are mapped as routes of their own, one of them still being built. */
const ONLY_TRACK: Record<string, RegExp> = { Ruter: /banen$|tunnelen$|ringen$|^Fellesstrekningen/ }
/** Indian and Italian long-distance trains go by a five-digit number, mainland China's by a letter and four. */
const TRAIN_NUMBER = /^(\d{5}|[CDGKTVYZ]\d{4})\b/

// CSS names mappers use.
const NAMED: Record<string, string> = { red: '#e0342c', blue: '#0a5fc4', green: '#1f9a4c', yellow: '#f2c21a', orange: '#f08a1c', purple: '#8a3fb0', brown: '#8a5a33', pink: '#e55a9b', gray: '#7a858f', grey: '#7a858f', silver: '#a5acb0', gold: '#c8a02c', black: '#2b2b2b', magenta: '#c4268a', cyan: '#1fa8c9', violet: '#7a3fb0', navy: '#1c3f8c', teal: '#178a8a', maroon: '#7d2230', lime: '#7ac143', aqua: '#14b1c4', skyblue: '#5db7de', deepskyblue: '#00a5e5', mediumblue: '#0a2fc4', darkblue: '#14287d', darkviolet: '#8a1fc4', orangered: '#f0501e', chocolate: '#c8641e', darkgreen: '#14642d', darkred: '#96141e', crimson: '#d2143c', lightblue: '#7dbedc', turquoise: '#28b9b4', olive: '#787d1e', indigo: '#4b1e8c' }
export function colourOf(raw: string | undefined): string | null {
  const t = raw?.split(';')[0].trim().toLowerCase()
  if (!t) return null
  if (/^#[0-9a-f]{6}$/.test(t)) return t
  if (/^#[0-9a-f]{3}$/.test(t)) return '#' + [...t.slice(1)].map((c) => c + c).join('')
  return NAMED[t] ?? null
}

// ---------- geometry, in metres around the city's middle

class Grid {
  private cells = new Map<string, { p: XY; a: number }[]>()
  constructor(private size: number) {}
  add(p: XY, angle: number) {
    const k = `${Math.floor(p[0] / this.size)},${Math.floor(p[1] / this.size)}`
    const cell = this.cells.get(k)
    if (cell) cell.push({ p, a: angle })
    else this.cells.set(k, [{ p, a: angle }])
  }
  /** Whether anything lies within `size` going the same way (either direction). */
  near(p: XY, angle: number, within = Math.PI / 5): boolean {
    const x = Math.floor(p[0] / this.size), y = Math.floor(p[1] / this.size)
    for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) {
      for (const q of this.cells.get(`${i},${j}`) ?? []) {
        if (Math.hypot(q.p[0] - p[0], q.p[1] - p[1]) > this.size) continue
        const d = Math.abs(q.a - angle) % Math.PI
        if (Math.min(d, Math.PI - d) <= within) return true
      }
    }
    return false
  }
}
const STEP = 25
/** The same line with a point at least every `STEP` metres. */
function dense(line: XY[]): XY[] {
  const out: XY[] = line.length ? [line[0]] : []
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP)
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return out
}
const angleAt = (line: XY[], i: number) => {
  const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)]
  return Math.atan2(b[1] - a[1], b[0] - a[0])
}
const lengthOf = (line: XY[]) => line.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0), 0)

/** Douglas-Peucker, without recursion. */
export function simplify(line: XY[], tolerance: number): XY[] {
  const keep = new Uint8Array(line.length)
  keep[0] = keep[line.length - 1] = 1
  const todo: XY[] = [[0, line.length - 1]]
  while (todo.length) {
    const [i, j] = todo.pop()!
    const a = line[i], b = line[j], dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy
    let far = tolerance, at = -1
    for (let k = i + 1; k < j; k++) {
      const t = len ? Math.max(0, Math.min(1, ((line[k][0] - a[0]) * dx + (line[k][1] - a[1]) * dy) / len)) : 0
      const d = Math.hypot(line[k][0] - a[0] - t * dx, line[k][1] - a[1] - t * dy)
      if (d > far) { far = d; at = k }
    }
    if (at >= 0) { keep[at] = 1; todo.push([i, at], [at, j]) }
  }
  return line.filter((_, i) => keep[i])
}

/** A route's ways, in the relation's order, joined where they meet. */
export function chainsOf(ways: XY[][]): XY[][] {
  const same = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1
  const out: XY[][] = []
  for (const way of ways) {
    const cur = out[out.length - 1]
    if (!cur) { out.push([...way]); continue }
    const first = way[0], last = way[way.length - 1], end = cur[cur.length - 1]
    if (same(end, first)) cur.push(...way.slice(1))
    else if (same(end, last)) cur.push(...[...way].reverse().slice(1))
    // The first way's direction is known only once the second is seen.
    else if (out.length && same(cur[0], first) && cur.length <= 400) { cur.reverse(); cur.push(...way.slice(1)) }
    else if (same(cur[0], last) && cur.length <= 400) { cur.reverse(); cur.push(...[...way].reverse().slice(1)) }
    else out.push([...way])
  }
  return out
}

export const encodeLine = (points: [number, number][]): string => {
  let out = '', lat = 0, lon = 0
  const put = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1; while (n >= 0x20) { out += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5 } out += String.fromCharCode(n + 63) }
  for (const [x, y] of points) { const a = Math.round(y * 1e5), b = Math.round(x * 1e5); put(a - lat); put(b - lon); lat = a; lon = b }
  return out
}

/** Letters of a name that tell stations apart: "42nd St–Port Authority" is one however it's dashed. */
export const plainName = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'av').replace(/\bave\b/g, 'av').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/(?<=.) station$/, '')
/** Where every platform is a stop named by its station and a bare number: "Richmond 9", "Banacha 03". */
const NUMBERED: Record<string, RegExp> = { melbourne: /(?<!terminal|stop) \d{1,2}[a-z]?$/i, sydney: /(?<!terminal|wharf|stop) \d{1,2}[a-z]?$/i, warsaw: / \d{2}$/ }
/** "Lewisham Platform 5", "Ivry-sur-Seine - Voie 2B" and "Atocha (Vía 7)" are Lewisham, Ivry-sur-Seine and Atocha. */
const withoutPlatform = (s: string, city: string) => {
  const name = s.trim().replace(/[\s.,–-]+\(?(?:platforms?|voie|v[ií]a|track|gleis)\s+\d+[a-z]?(?:\s*[-–&/]\s*\d+[a-z]?)?\)?$/i, '') || s.trim()
  return NUMBERED[city] ? name.replace(NUMBERED[city], '') || name : name
}

export interface Box { south: number; west: number; north: number; east: number }

/** An operator's own list of its stations and what calls there by day. OpenStreetMap's routes include
 *  the night's, when the 4 stops at every local station. */
export interface OfficialStations { network: string; stations: { name: string; group: string; lat: number; lon: number; refs: string[] }[] }
/** The MTA's subway stations, data.ny.gov 39hk-dx4f. */
export function parseMTA(rows: Record<string, string>[]): OfficialStations {
  return {
    network: 'NYC Subway',
    stations: rows.flatMap((r) => {
      const lat = Number(r.gtfs_latitude), lon = Number(r.gtfs_longitude)
      return r.stop_name && r.daytime_routes && Number.isFinite(lat) && Number.isFinite(lon) ? [{ name: r.stop_name, group: r.complex_id, lat, lon, refs: r.daytime_routes.split(' ').filter(Boolean) }] : []
    }),
  }
}

export function buildTransit(elements: RouteElement[], city: { id: string; name: string; box: Box; osmBase: string }, official?: OfficialStations): TransitCity {
  const { box } = city
  const lat0 = (box.south + box.north) / 2, lon0 = (box.west + box.east) / 2
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180), ky = 111_320
  const xy = (p: { lat: number; lon: number }): XY => [(p.lon - lon0) * kx, (p.lat - lat0) * ky]
  const lonLat = (p: XY): [number, number] => [p[0] / kx + lon0, p[1] / ky + lat0]
  const margin = 0.02
  const inside = (p: XY) => { const [x, y] = lonLat(p); return x >= box.west - margin && x <= box.east + margin && y >= box.south - margin && y <= box.north + margin }

  const nodes = new Map<number, RouteElement>(), ways = new Map<number, XY[]>()
  for (const e of elements) {
    if (e.type === 'node') nodes.set(e.id, e)
    // A platform mapped as a line isn't track.
    else if (e.type === 'way' && e.geometry && !e.tags?.public_transport?.includes('platform') && e.tags?.railway !== 'platform') {
      const line = e.geometry.filter((p): p is { lat: number; lon: number } => !!p).map(xy)
      if (line.length > 1) ways.set(e.id, line)
    }
  }

  // Of a station's stops, some have its English name and some don't.
  const english = new Map<string, string>()
  for (const n of nodes.values()) if (n.tags?.name && n.tags['name:en']) english.set(withoutPlatform(n.tags.name, city.id), withoutPlatform(n.tags['name:en'], city.id))

  // One variant of a line is often tagged without the colour the others have.
  const writtenRef = (t: Record<string, string>) => (t['ref:en'] ?? t.ref ?? '').split(';')[0].trim().replace(/^<(.+)>$/, '$1') // "<6>" is the 6's express
  const plain = new Set(elements.flatMap((e) => e.type === 'relation' && e.tags?.ref && !e.tags.ref.includes('=') ? [e.tags.ref] : []))
  // Melbourne writes a through train as "WFY=>CBE", its two ends. Its line is the one of them that has its own trains.
  const refOf = (t: Record<string, string>) => { const ref = writtenRef(t); return ref.includes('=') ? ref.split(/=>?/).map((x) => x.trim()).map((x) => x === 'EPH' ? 'PKM' : x).find((x) => plain.has(x)) ?? '' : ref }
  const tagged = new Map<string, string>()
  for (const r of elements) {
    const c = r.type === 'relation' && r.tags ? colourOf(r.tags.colour ?? r.tags.color) : null
    if (c && refOf(r.tags!)) tagged.set(`${r.tags!.route}|${refOf(r.tags!)}`, tagged.get(`${r.tags!.route}|${refOf(r.tags!)}`) ?? c)
  }
  const routes: Route[] = []
  for (const r of elements) {
    const mode = r.type === 'relation' ? MODES[r.tags?.route ?? ''] : undefined
    if (!mode || !r.tags) continue
    const t = r.tags, network = (t['network:en'] ?? t.network ?? t['operator:en'] ?? t.operator ?? '').split(';')[0].trim()
    if (mode === 'rail' && INTERCITY.test(`${network} ${t.operator ?? ''} ${t.name ?? ''} ${t.service ?? ''} ${t.ref ?? ''}`) || (mode === 'rail' && TRAIN_NUMBER.test(t.ref ?? ''))) continue
    if (mode === 'ferry' && NOT_A_FERRY.test(`${network} ${t.operator ?? ''} ${t.name ?? ''}`)) continue
    if (mode === 'metro' && !t.ref && ONLY_TRACK[network]?.test(t.name ?? '')) continue
    if (/^(proposed|construction|abandoned|disused)$/.test(t.state ?? '')) continue
    // Railways that number each train, not each line: they are drawn as one line, without the numbers.
    const each = mode === 'rail' && EACH_TRAIN.test(network), ref = each ? '' : refOf(t)
    if (PLANNED.test(t.name ?? '') || (/^\d{4}/.test(t.start_date ?? '') && t.start_date > city.osmBase)) continue
    if (NOT_OPEN.has(ref) || t.by_night === 'only' || NIGHT_ONLY[network]?.test(ref)) continue
    const company = COMPANY[network] ?? COMPANY[t.operator ?? '']
    const called = [t['name:en'], t.name, t.ref].filter(Boolean).join(' '), run = [network, t.network, t['operator:en'], t.operator].filter((x): x is string => !!x)
    const known = KNOWN.find(([m, who, name]) => m === mode && (run.length ? run : ['']).some((x) => who.test(x)) && name.test(called))
    const say = (c: string | null | undefined, whose: ColourSource): [string, ColourSource] | undefined => (c ? [c.toLowerCase(), whose] : undefined)
    const plainly: [string, ColourSource] = [PLAIN[mode], 'plain']
    const settled = known?.[4] === 'operator' && SETTLED[city.id] === mode ? known[3] : undefined
    const lone = !network && ONLY_COMPANY[city.id]?.[0] === mode ? ONLY_COMPANY[city.id][1] : network
    let [colour, whose] = each ? plainly : say(OFFICIAL[lone]?.[ref] ?? settled, 'operator') ?? say(colourOf(t.colour ?? t.color) ?? (ref ? tagged.get(`${t.route}|${ref}`) : undefined), 'openstreetmap') ?? say(BY_REF[ref], 'wikipedia')
      ?? say(known?.[3], known?.[4] ?? 'plain') ?? say(mode === 'ferry' ? FERRY_REF[ref] : undefined, 'gtfs') ?? say(company, network === 'Seattle Streetcar' ? 'gtfs' : 'wikipedia') ?? plainly
    // White on a map is no line.
    if (colour === '#ffffff') [colour, whose] = plainly
    const track = (r.members ?? []).filter((m) => m.type === 'way' && !m.role.includes('platform') && !m.role.includes('stop')).flatMap((m) => ways.get(m.ref) ? [ways.get(m.ref)!] : [])
    // Clipped to the city: a commuter line runs on for a hundred miles.
    const chains = chainsOf(track).flatMap((c) => {
      const runs: XY[][] = [[]]
      for (const p of dense(c)) { if (inside(p)) runs[runs.length - 1].push(p); else if (runs[runs.length - 1].length) runs.push([]) }
      return runs.filter((run) => run.length > 1)
    })
    const stops = (r.members ?? []).filter((m) => m.type === 'node').flatMap((m) => {
      const n = nodes.get(m.ref), local = withoutPlatform(n?.tags?.name ?? '', city.id), name = withoutPlatform(n?.tags?.['name:en'] ?? '', city.id) || english.get(local) || local
      if (!n || !name || typeof n.lat !== 'number' || typeof n.lon !== 'number' || /entrance/.test(m.role) || n.tags?.railway === 'subway_entrance') return []
      const at = xy(n as { lat: number; lon: number })
      return inside(at) ? [{ name, at }] : []
    })
    if (chains.length || stops.length) routes.push({ mode, ref: SHOWN_AS[ref] ?? ref, colour, whose, network, chains, stops })
  }

  // One line per colour: each route adds only the stretches not beside one already there.
  const colours = [...new Set(routes.map((r) => r.colour))].sort()
  const near = new Map<string, Grid>()
  const kept: { route: Route; line: XY[] }[] = []
  for (const colour of colours) {
    const grid = new Grid(45)
    near.set(colour, grid)
    const chains = routes.filter((r) => r.colour === colour).flatMap((route) => route.chains.map((line) => ({ route, line }))).sort((a, b) => b.line.length - a.line.length)
    for (const { route, line } of chains) {
      const covered = line.map((p, i) => grid.near(p, angleAt(line, i)))
      let run: XY[] = []
      const flush = (end?: XY) => {
        if (end && run.length) run.push(end)
        // Crossovers and the ends of platforms aren't lines.
        if (run.length > 1 && lengthOf(run) > (covered.some(Boolean) ? 250 : 60)) kept.push({ route, line: run })
        run = []
      }
      line.forEach((p, i) => {
        if (covered[i]) flush(p)
        else { if (!run.length && i > 0) run.push(line[i - 1]); run.push(p) }
      })
      flush()
      line.forEach((p, i) => grid.add(p, angleAt(line, i)))
    }
  }

  // Which services run on each stretch, and which other colours beside it.
  const serviceKey = (r: Route) => `${r.colour}|${r.ref}`
  const service = new Map<string, Grid>()
  for (const r of routes) {
    let g = service.get(serviceKey(r))
    if (!g) service.set(serviceKey(r), g = new Grid(60))
    for (const c of r.chains) c.forEach((p, i) => g!.add(p, angleAt(c, i)))
  }
  const refsOf = new Map(colours.map((c) => [c, [...new Set(routes.filter((r) => r.colour === c && r.ref).map((r) => r.ref))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))]))
  const lines: TransitCity['lines'] = []
  for (const { route, line } of kept) {
    const keys = line.map((p, i) => {
      const a = angleAt(line, i)
      // Ferries keep to themselves; so do railways and the metro under them.
      const beside = route.mode === 'ferry' ? [route.colour] : colours.filter((c) => c === route.colour || near.get(c)!.near(p, a, Math.PI / 7))
      const refs = refsOf.get(route.colour)!.filter((ref) => service.get(`${route.colour}|${ref}`)?.near(p, a))
      return JSON.stringify([beside.indexOf(route.colour), beside.length, refs])
    })
    // A change that lasts a few steps is a crossing, not another corridor.
    const settled = [...keys]
    for (let i = 0; i < settled.length;) {
      let j = i
      while (j < keys.length && keys[j] === keys[i]) j++
      if (j - i < 10 && i > 0) for (let k = i; k < j; k++) settled[k] = settled[i - 1]
      i = j
    }
    for (let i = 0; i < settled.length;) {
      let j = i
      while (j < settled.length && settled[j] === settled[i]) j++
      let piece = line.slice(i, Math.min(line.length, j + 1))
      if (piece.length > 1) {
        const [rank, of, refs] = JSON.parse(settled[i]) as [number, number, string[]]
        // All of a corridor's lines run the same way, or their places in it would swap.
        const a = piece[0], b = piece[piece.length - 1]
        if (b[0] - a[0] + (b[1] - a[1]) < 0) piece = [...piece].reverse()
        lines.push({ colour: route.colour, mode: route.mode, refs, network: route.network, rank, of, path: encodeLine(simplify(piece, 4).map(lonLat)) })
      }
      i = j
    }
  }

  // Stations: stops of one name close together, with every service that calls.
  interface Station { name: string; votes: Map<string, number>; sum: XY; n: number; services: Map<string, { ref: string; colour: string }>; modes: Set<TransitMode>; networks: Set<string>; group?: string }
  const stations = new Map<string, Station[]>()
  const colourFor = (ref: string) => OFFICIAL[official!.network]?.[ref]?.toLowerCase() ?? routes.find((r) => r.ref === ref && r.mode === 'metro')?.colour ?? PLAIN.metro
  const own: Route[] = (official?.stations ?? []).flatMap((s) => s.refs.map((ref) => ({ mode: 'metro' as const, ref, colour: colourFor(ref), whose: 'operator' as const, network: official!.network, chains: [], stops: [{ name: s.name, at: xy(s), group: s.group }] })))
  for (const r of [...routes.filter((x) => x.network !== official?.network), ...own]) for (const s of r.stops) {
    if (!inside(s.at)) continue
    const key = s.group ? `official ${s.group}` : plainName(s.name)
    const list = stations.get(key) ?? []
    let st = list.find((x) => Math.hypot(x.sum[0] / x.n - s.at[0], x.sum[1] / x.n - s.at[1]) < (s.group ? 230 : 260))
    if (!st) { list.push(st = { name: s.name, votes: new Map(), sum: [0, 0], n: 0, services: new Map(), modes: new Set(), networks: new Set(), group: s.group }); stations.set(key, list) }
    st.sum = [st.sum[0] + s.at[0], st.sum[1] + s.at[1]]
    st.n++
    st.votes.set(s.name, (st.votes.get(s.name) ?? 0) + 1)
    st.modes.add(r.mode)
    if (r.network) st.networks.add(r.network)
    st.services.set(serviceKey(r), { ref: r.ref, colour: r.colour })
  }
  // What the order of the stops left as two: a station's far platforms, or the MTA's own Clifton and
  // OpenStreetMap's a metre from it. Two of the MTA's stay two, as it has them: its riders change on foot.
  const named = new Map<string, Station[]>()
  for (const st of [...stations.values()].flat()) named.set(plainName(st.name), [...(named.get(plainName(st.name)) ?? []), st])
  const twin = (a: Station, b: Station) => {
    if (a.group && b.group) return false
    const apart = Math.hypot(a.sum[0] / a.n - b.sum[0] / b.n, a.sum[1] / a.n - b.sum[1] / b.n)
    return apart < (a.group || b.group ? 150 : [...a.services.keys()].some((k) => b.services.has(k)) ? 330 : 260)
  }
  for (const list of named.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    if (!twin(list[i], list[j])) continue
    const [into, from] = list[j].group ? [list[j], list[i]] : [list[i], list[j]]
    if (!into.group) { into.sum = [into.sum[0] + from.sum[0], into.sum[1] + from.sum[1]]; into.n += from.n; for (const [k, v] of from.votes) into.votes.set(k, (into.votes.get(k) ?? 0) + v) }
    for (const [k, v] of from.services) into.services.set(k, v)
    for (const m of from.modes) into.modes.add(m)
    for (const n of from.networks) into.networks.add(n)
    list[i] = into
    list.splice(j, 1)
    // Its middle has moved, so another may now be near.
    i = -1
    break
  }
  const order: TransitMode[] = ['metro', 'rail', 'light_rail', 'monorail', 'tram', 'ferry']
  // Past the box's edge there are stops but no track: the servers cut the ways at it.
  const within = (p: XY) => { const [x, y] = lonLat(p); return x >= box.west && x <= box.east && y >= box.south && y <= box.north }
  const reached = (s: Station) => { const p: XY = [s.sum[0] / s.n, s.sum[1] / s.n]; return within(p) || kept.some(({ line }) => line.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 300)) }
  const out: TransitCity['stations'] = [...named.values()].flat().filter(reached).map((s) => {
    const [lon, lat] = lonLat([s.sum[0] / s.n, s.sum[1] / s.n])
    return {
      name: [...s.votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0], lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5,
      mode: order.find((m) => s.modes.has(m))!, networks: [...s.networks].sort(),
      lines: [...s.services.values()].sort((a, b) => colours.indexOf(a.colour) - colours.indexOf(b.colour) || a.ref.localeCompare(b.ref, 'en', { numeric: true })).map((x) => [x.ref, x.colour] as [string, string]),
    }
  })
  out.sort((a, b) => a.lat - b.lat || a.lon - b.lon)
  const sources: Record<string, ColourSource[]> = {}
  for (const colour of [...new Set([...lines.map((l) => l.colour), ...out.flatMap((s) => s.lines.map((l) => l[1]))])].sort()) {
    const said = new Set([...routes, ...own].filter((r) => r.colour === colour).map((r) => r.whose))
    sources[colour] = COLOUR_SOURCES.filter((w) => said.has(w))
  }
  return { id: city.id, osmBase: city.osmBase, colours: sources, lines, stations: out }
}
