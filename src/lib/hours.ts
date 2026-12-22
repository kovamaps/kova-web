// Google's weekday lines ("Monday: 11:30 AM – 9:30 PM") as spans of the day, for the week chart
// on the place card. The text itself is always shown too, so an unreadable line only loses its bar.

export interface Span { start: number; end: number }

/** Splits "Monday: 9 AM – 5 PM" into its day and hours. */
export function splitDay(line: string): { day: string; hours: string } {
  const i = line.indexOf(':')
  return i < 0 ? { day: line, hours: '' } : { day: line.slice(0, i), hours: line.slice(i + 1).trim() }
}

function minutes(text: string, fallback?: string): number | null {
  const m = text.match(/^(\d{1,2})(?::(\d{2}))?\s*([AP]M)?$/i)
  if (!m) return null
  const half = (m[3] ?? fallback)?.toUpperCase()
  const hour = Number(m[1])
  if (hour > 24 || (half && (hour > 12 || hour === 0))) return null
  return (half ? (hour % 12) + (half === 'PM' ? 12 : 0) : hour) * 60 + Number(m[2] ?? 0)
}

/** Minutes from midnight; an end past midnight runs over 1440. Null when the text can't be read. */
export function openSpans(hours: string): Span[] | null {
  if (/24 hours/i.test(hours)) return [{ start: 0, end: 1440 }]
  if (/^closed$/i.test(hours.trim())) return []
  const spans: Span[] = []
  for (const part of hours.split(',')) {
    const [from, to, extra] = part.split(/[–—-]/).map((s) => s.replace(/\s+/g, ' ').trim())
    if (!from || !to || extra !== undefined) return null
    // "12:00 – 4:00 PM" names the half once, for both ends.
    const start = minutes(from, to.match(/[AP]M$/i)?.[0])
    const end = minutes(to)
    if (start === null || end === null) return null
    spans.push({ start, end: end <= start ? end + 1440 : end })
  }
  return spans
}

/** The chart runs 4 AM to 4 AM, so a bar open past midnight stays in one piece. */
const DAY_START = 240
export function chartBars(spans: Span[]): { left: number; width: number }[] {
  return spans.flatMap((s) => {
    if (s.end - s.start >= 1440) return [{ left: 0, width: 100 }]
    // Hours that begin between midnight and 4 AM belong at the late end of the chart.
    const shift = s.end <= DAY_START ? 1440 : 0
    const left = Math.max(0, s.start + shift - DAY_START), right = Math.min(1440, s.end + shift - DAY_START)
    return right > left ? [{ left: (left / 1440) * 100, width: ((right - left) / 1440) * 100 }] : []
  })
}
