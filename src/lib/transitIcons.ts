// The Transit layer's images, drawn on a canvas when the map first asks for one: line bullets in a row
// ("A C E" on the MTA's blue), and a small badge for each kind of stop.
import { inkOn } from './transitCities'

export const TRANSIT_RATIO = 3
export const ROW = 'kova-lines:'
export const STOP_ICON = 'kova-stop-'

/** Bus routes' dashes, and the plate for their numbers. */
export const BUS_PLATE = 'kova-bus-plate-'
export const BUS_COLOUR = { light: '#0b6e7f', dark: '#5fd3e6' }

const FONT = (size: number) => `700 ${size}px -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif`

function context(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = Math.ceil(w * TRANSIT_RATIO)
  c.height = Math.ceil(h * TRANSIT_RATIO)
  const g = c.getContext('2d')!
  g.scale(TRANSIT_RATIO, TRANSIT_RATIO)
  return { c, g, data: () => g.getImageData(0, 0, c.width, c.height) }
}

const H = 16
/** A row of bullets from its name (badgeRow): `A~0062CF|C~0062CF|~e0342c`. */
export function drawRow(row: string): ImageData | null {
  const items = row.split('|').map((x) => { const i = x.lastIndexOf('~'); return { text: x.slice(0, i), colour: `#${x.slice(i + 1)}` } }).filter((x) => /^#[0-9a-f]{6}$/i.test(x.colour))
  if (!items.length) return null
  const probe = context(1, 1).g
  probe.font = FONT(11)
  // One letter is a circle; "U2" or "RWS" a pill; a line known by a name only a small dot.
  const widths = items.map((x) => (x.text ? Math.max(H, probe.measureText(x.text).width + 8) : 10))
  const gap = 2, edge = 1.9
  const { g, data } = context(widths.reduce((a, b) => a + b + gap, -gap) + edge * 2, H + edge * 2)
  let x = edge
  items.forEach(({ text, colour }, i) => {
    const w = widths[i], h = text ? H : 10, y = edge + (H - h) / 2
    g.beginPath()
    g.roundRect(x, y, w, h, h / 2)
    g.fillStyle = colour
    g.fill()
    // A white ring, and a hairline of shade round it that keeps a yellow bullet's edge on a pale street.
    g.lineWidth = 3
    g.strokeStyle = 'rgba(20, 26, 38, 0.22)'
    g.stroke()
    g.lineWidth = 2
    g.strokeStyle = '#ffffff'
    g.stroke()
    g.fill()
    if (text) {
      g.font = FONT(11)
      g.textAlign = 'center'
      g.textBaseline = 'alphabetic'
      g.fillStyle = inkOn(colour)
      g.fillText(text, x + w / 2, edge + H / 2 + 4)
    }
    x += w + gap
  })
  return data()
}

// Material Symbols shapes (Apache 2.0) on a 24-unit square.
const RAIL = 'M12 2c-4.42 0-8 .5-8 4v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h12v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm3.5-6H6V6h5v5zm5.5 6c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm1.5-6h-5V6h5v5z'
export const STOPS = {
  rail: { colour: '#5b5fc7', glyph: RAIL },
  metro: { colour: '#0a6fd1', glyph: RAIL },
  tram: { colour: '#3c8d5a', glyph: 'M19 16.94V8.5c0-2.79-2.61-3.4-6.01-3.49l.76-1.51H17V2H7v1.5h4.75l-.76 1.52C7.86 5.11 5 5.73 5 8.5v8.44c0 1.45 1.19 2.66 2.59 2.97L6 21.5v.5h2.23l2-2H14l2 2h2v-.5L16.5 20h-.08c1.69 0 2.58-1.37 2.58-3.06zm-7 1.56c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm5-4.5H7V9h10v5z' },
  ferry: { colour: '#1c7fa6', glyph: 'M20 21c-1.39 0-2.78-.47-4-1.32-2.44 1.71-5.56 1.71-8 0C6.78 20.53 5.39 21 4 21H2v2h2c1.38 0 2.74-.35 4-.99 2.52 1.29 5.48 1.29 8 0 1.26.65 2.62.99 4 .99h2v-2h-2zM3.95 19H4c1.6 0 3.02-.88 4-2 .98 1.12 2.4 2 4 2s3.02-.88 4-2c.98 1.12 2.4 2 4 2h.05l1.89-6.68c.08-.26.06-.54-.06-.78s-.34-.42-.6-.5L20 10.62V6c0-1.1-.9-2-2-2h-3V1H9v3H6c-1.1 0-2 .9-2 2v4.62l-1.29.42c-.26.08-.48.26-.6.5s-.15.52-.06.78L3.95 19zM6 6h12v3.97L12 8 6 9.97V6z' },
  bus: { colour: '#2f74c9', glyph: 'M4 16c0 .88.39 1.67 1 2.22V20c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h8v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1.78c.61-.55 1-1.34 1-2.22V6c0-3.5-3.58-4-8-4s-8 .5-8 4v10zm3.5 1c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm9 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm1.5-6H6V6h12v5z' },
  entrance: { colour: '#3f4a5c', glyph: 'M3 20h5v-4h4v-4h4V8h5V5h-8v4H9v4H5v4H3v3z' },
} as const
export type StopIcon = keyof typeof STOPS

export function drawStop(kind: StopIcon): ImageData {
  const { colour, glyph } = STOPS[kind], size = 18
  const { g, data } = context(size, size)
  g.beginPath()
  g.roundRect(1, 1, size - 2, size - 2, kind === 'entrance' ? 3.5 : 5)
  g.fillStyle = colour
  g.fill()
  g.lineWidth = 1
  g.strokeStyle = 'rgba(255, 255, 255, 0.9)'
  g.stroke()
  g.translate(3.4, 3.4)
  g.scale((size - 6.8) / 24, (size - 6.8) / 24)
  g.fillStyle = '#ffffff'
  g.fill(new Path2D(glyph), 'evenodd')
  return data()
}

const PLATE = 16
/** A small plate with square shoulders, stretched to its text. */
function drawPlate(colour: string): ImageData {
  const { g, data } = context(PLATE, PLATE)
  g.beginPath()
  g.roundRect(0.75, 0.75, PLATE - 1.5, PLATE - 1.5, 3)
  g.fillStyle = colour
  g.fill()
  g.lineWidth = 1.2
  g.strokeStyle = 'rgba(255, 255, 255, 0.95)'
  g.stroke()
  return data()
}
/** How an image of ours stretches: a plate in its middle only, so its corners stay corners. */
export function imageOptions(id: string): { pixelRatio: number; stretchX?: [number, number][]; stretchY?: [number, number][]; content?: [number, number, number, number] } {
  if (!id.startsWith(BUS_PLATE)) return { pixelRatio: TRANSIT_RATIO }
  const a = 5 * TRANSIT_RATIO, b = (PLATE - 5) * TRANSIT_RATIO, edge = 2 * TRANSIT_RATIO, end = PLATE * TRANSIT_RATIO - edge
  return { pixelRatio: TRANSIT_RATIO, stretchX: [[a, b]], stretchY: [[a, b]], content: [edge, edge, end, end] }
}

/** The image a layer asked for by name, if it is one of ours. */
export function transitImage(id: string): ImageData | null {
  if (id.startsWith(BUS_PLATE)) return drawPlate(BUS_COLOUR[id.endsWith('dark') ? 'dark' : 'light'])
  if (id.startsWith(ROW)) return drawRow(id.slice(ROW.length))
  const kind = id.startsWith(STOP_ICON) ? id.slice(STOP_ICON.length) : ''
  return Object.hasOwn(STOPS, kind) ? drawStop(kind as StopIcon) : null
}
