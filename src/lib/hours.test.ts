import { describe, expect, it } from 'vitest'
import { chartBars, currentIndex, openLine, openSpans, splitDay, todayIndex } from './hours'

describe('opening hours', () => {
  it('splits the day from its hours at the first colon only', () => {
    expect(splitDay('Monday: 11:30 AM – 9:30 PM')).toEqual({ day: 'Monday', hours: '11:30 AM – 9:30 PM' })
  })
  it('reads ranges, including Google’s narrow spaces', () => {
    expect(openSpans('11:30\u202fAM\u2009–\u20099:30\u202fPM')).toEqual([{ start: 690, end: 1290 }])
  })
  it('shares one AM/PM across a range and reads split days', () => {
    expect(openSpans('12:00 – 4:00 PM, 5:00 – 9:30 PM')).toEqual([{ start: 720, end: 960 }, { start: 1020, end: 1290 }])
  })
  it('runs past midnight', () => {
    expect(openSpans('6:00 PM – 2:00 AM')).toEqual([{ start: 1080, end: 1560 }])
    expect(openSpans('6:00 AM – 12:00 AM')).toEqual([{ start: 360, end: 1440 }])
  })
  it('knows closed, 24 hours and unreadable text', () => {
    expect(openSpans('Closed')).toEqual([])
    expect(openSpans('Open 24 hours')).toEqual([{ start: 0, end: 1440 }])
    expect(openSpans('By appointment')).toBeNull()
    expect(openSpans('')).toBeNull()
  })
  it('keeps every bar inside the chart', () => {
    expect(chartBars([{ start: 0, end: 1440 }])).toEqual([{ left: 0, width: 100 }])
    for (const s of [{ start: 60, end: 180 }, { start: 180, end: 600 }, { start: 1080, end: 1800 }]) {
      const drawn = chartBars([s]).reduce((sum, b) => sum + b.width, 0) * 14.4
      expect(drawn).toBeCloseTo(s.end - s.start) // no hours lost at the 4 AM edge
      for (const b of chartBars([s])) {
        expect(b.left).toBeGreaterThanOrEqual(0)
        expect(b.width).toBeGreaterThan(0)
        expect(b.left + b.width).toBeLessThanOrEqual(100.0001)
      }
    }
  })
})

describe('the status line', () => {
  const week = ['Monday: 12:00 – 3:00 PM, 5:00 – 10:00 PM', 'Tuesday: 6:00 PM – 2:00 AM', 'Wednesday: Closed', 'Thursday: 9:00 AM – 5:00 PM', 'Friday: Open 24 hours', 'Saturday: 10:00 AM – 4:00 PM', 'Sunday: Closed']
  // 21 December 2026 is a Monday.
  const at = (day: number, hour: number) => new Date(2026, 11, 20 + day, hour)
  it('names the end of the shift under way, not of the day', () => {
    expect(openLine(true, week, at(1, 13))).toEqual({ open: true, text: 'Closes 3:00 PM' })
    expect(openLine(true, week, at(1, 18))).toEqual({ open: true, text: 'Closes 10:00 PM' })
  })
  it('names the next shift during a break and after hours', () => {
    expect(openLine(false, week, at(1, 16)).text).toBe('Opens 5:00 PM')
    expect(openLine(false, week, at(1, 23)).text).toBe('Opens Tue 6:00 PM')
    expect(openLine(false, week, at(3, 12)).text).toBe('Opens Thu 9:00 AM')
  })
  it('knows a night that began yesterday, and 24 hours', () => {
    expect(openLine(true, week, at(3, 1)).text).toBe('Closes 2:00 AM')
    expect(openLine(true, week, at(5, 3)).text).toBe('24 hours')
  })
  it('keeps to the night that began yesterday until it ends', () => {
    const day = (open: boolean | undefined, d: number, hour: number) => splitDay(week[currentIndex(open, week, at(d, hour))]).day
    expect(day(true, 3, 1)).toBe('Tuesday') // Wednesday 1 AM, open since Tuesday 6 PM
    expect(day(false, 3, 1)).toBe('Wednesday') // Google says closed
    expect(day(true, 3, 2)).toBe('Wednesday')
    expect(day(true, 2, 19)).toBe('Tuesday')
    expect(day(true, 6, 1)).toBe('Saturday') // 24 hours on Friday ends at midnight
  })
  it('gives no time when the schedule and the clock disagree, or say nothing', () => {
    expect(openLine(true, week, at(3, 12))).toEqual({ open: true, text: '' })
    expect(openLine(false, week, at(1, 13))).toEqual({ open: false, text: '' })
    expect(openLine(true, [], at(1, 13))).toEqual({ open: true, text: '' })
    expect(openLine(undefined, week)).toEqual({ open: undefined, text: '' })
  })
  it('finds today by name when the week starts on Sunday', () => {
    expect(todayIndex([week[6], ...week.slice(0, 6)], at(1, 9))).toBe(1)
  })
})
