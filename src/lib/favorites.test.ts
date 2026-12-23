import { describe, expect, it } from 'vitest'
import { placeOfFavorite, roleLabel, sortedFavorites, updateFavorite } from './favorites'
import type { FavoritePlace } from './types'
import { isIndoorAmenity } from './venues'
const rows: FavoritePlace[] = [
  { id: 'A', title: 'Old home', subtitle: '', latitude: 1, longitude: 2, role: 'home' },
  { id: 'B', title: 'Office', subtitle: '', latitude: 3, longitude: 4, role: 'work' },
  { id: 'C', title: 'New home', subtitle: '', latitude: 5, longitude: 6 },
]
describe('opening a favourite', () => {
  const jfk = { id: 'D', subtitle: '', latitude: 40.644, longitude: -73.783 }
  it('goes by what was saved, and by its own name rather than yours', () => {
    expect(placeOfFavorite({ ...jfk, title: 'Bank of America', facility: true })).toMatchObject({ title: 'Bank of America', facility: true })
    expect(placeOfFavorite({ ...jfk, title: 'Gate B22', customTitle: 'Mum lands here' })).toMatchObject({ title: 'Mum lands here', facility: true })
    expect(placeOfFavorite({ ...jfk, title: 'Shake Shack', customTitle: 'Security' }).facility).toBe(false)
    expect(placeOfFavorite({ ...jfk, title: 'Shake Shack' }).facility).toBeUndefined()
  })
  it('still knows a gate after the iPhone app saved it without `facility`', () => {
    const { facility: _, ...fromPhone } = { ...jfk, title: 'Gate B22', facility: true }
    expect(isIndoorAmenity(placeOfFavorite(fromPhone))).toBe(true)
    expect(isIndoorAmenity(placeOfFavorite({ ...fromPhone, customTitle: 'Mum lands here' }))).toBe(true)
  })
})
describe('iOS favorite roles', () => {
  it('moves Home without changing Work or dropping future JSON fields', () => {
    const extended = { ...rows[2], futureField: 'preserve' }
    const next = updateFavorite([...rows.slice(0, 2), extended], 'C', { role: 'home' })
    expect(next.map((f) => f.role)).toEqual([null, 'work', 'home'])
    expect(next[2]).toMatchObject({ futureField: 'preserve' })
    expect(rows[0].role).toBe('home')
  })
  it('clears only the selected role and preserves it when editing the name', () => {
    expect(updateFavorite(rows, 'A', { role: null })[1].role).toBe('work')
    expect(updateFavorite(rows, 'A', { customTitle: 'My home' })[0].role).toBe('home')
    expect(updateFavorite(rows, 'missing', { role: 'home' })).toBe(rows)
  })
  it('orders Home, Work then other places without mutating input; unknown roles fall back', () => {
    expect(sortedFavorites([rows[2], rows[1], rows[0]]).map((f) => f.id)).toEqual(['A', 'B', 'C'])
    expect(roleLabel('future-role')).toBeNull()
  })
})
