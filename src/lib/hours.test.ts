import { describe, expect, it } from 'vitest'
import { chartBars, openSpans, splitDay } from './hours'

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
      for (const b of chartBars([s])) {
        expect(b.left).toBeGreaterThanOrEqual(0)
        expect(b.width).toBeGreaterThan(0)
        expect(b.left + b.width).toBeLessThanOrEqual(100.0001)
      }
    }
  })
})
