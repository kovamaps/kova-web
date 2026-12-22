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

/** The chart runs 4 AM to 4 AM, so most late nights stay in one piece. Hours that cross 4 AM
 *  become two bars, one at each end, so the bars always add up to the hours open. */
const DAY = 1440
const CHART_START = 240
export function chartBars(spans: Span[]): { left: number; width: number }[] {
  return spans.flatMap((s) => {
    if (s.end - s.start >= DAY) return [{ left: 0, width: 100 }]
    return [-DAY, 0, DAY].flatMap((shift) => {
      const left = Math.max(0, s.start + shift - CHART_START), right = Math.min(DAY, s.end + shift - CHART_START)
      return right > left ? [{ left: (left / DAY) * 100, width: ((right - left) / DAY) * 100 }] : []
    })
  })
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** Today's line, found by name; Google lists Monday first when the names aren't English. */
export function todayIndex(week: string[], now = new Date()): number {
  const named = week.findIndex((line) => splitDay(line).day === DAY_NAMES[now.getDay()])
  return named >= 0 ? named : (now.getDay() + 6) % 7
}

/** The line in force now: yesterday's while a night that began then is still running (a bar open
 *  6 PM – 2 AM, seen at 1 AM), otherwise today's. As in openLine, open or not is Google's word. */
export function currentIndex(openNow: boolean | undefined, week: string[], now = new Date()): number {
  const today = todayIndex(week, now)
  if (!openNow) return today
  const minute = now.getHours() * 60 + now.getMinutes()
  const spansOn = (i: number) => openSpans(splitDay(week[i] ?? '').hours) ?? []
  const yesterday = (today + 6) % 7
  const running = spansOn(yesterday).some((s) => minute + DAY < s.end)
  return running && !spansOn(today).some((s) => s.start <= minute && minute < s.end) ? yesterday : today
}

const clock = (m: number) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m % DAY < 720 ? 'AM' : 'PM'}`

/** What follows "Open" or "Closed": the end of the current shift, or the start of the next one.
 *  Whether it is open is Google's word. When the schedule and this device's clock don't agree with
 *  it (a place in another time zone, holiday hours), no time is given rather than a guess. */
export function openLine(openNow: boolean | undefined, week: string[] = [], now = new Date()): { open: boolean | undefined; text: string } {
  if (openNow === undefined) return { open: undefined, text: '' }
  const nothing = { open: openNow, text: '' }
  const today = todayIndex(week, now)
  const spansOn = (offset: number) => openSpans(splitDay(week[(today + offset + 7) % 7] ?? '').hours)
  const minute = now.getHours() * 60 + now.getMinutes()
  const todays = spansOn(0)
  if (!todays) return nothing
  const overnight = (spansOn(-1) ?? []).map((s) => ({ start: s.start - DAY, end: s.end - DAY }))
  const current = [...overnight, ...todays].find((s) => s.start <= minute && minute < s.end)
  if (openNow) {
    if (!current) return nothing
    return { open: true, text: current.end - current.start >= DAY ? '24 hours' : `Closes ${clock(current.end)}` }
  }
  if (current) return nothing
  const later = todays.find((s) => s.start > minute)
  if (later) return { open: false, text: `Opens ${clock(later.start)}` }
  for (let offset = 1; offset < 7; offset++) {
    const next = spansOn(offset)
    if (!next) return nothing
    if (next.length) return { open: false, text: `Opens ${splitDay(week[(today + offset) % 7]).day.slice(0, 3)} ${clock(next[0].start)}` }
  }
  return nothing
}
