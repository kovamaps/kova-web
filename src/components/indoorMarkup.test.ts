import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DirectoryItem } from '../lib/airportDirectory'
import { IndoorDirectory } from './IndoorDirectory'
import { IndoorFloorPicker } from './IndoorFloorPicker'

const item = (n: number, more: Partial<DirectoryItem> = {}): DirectoryItem => ({ key: `k${n}`, name: `B${n}`, category: 'gates', floorLabel: 'Level 2', latitude: 0, longitude: 0, terminal: 'Terminal 4', ...more })
const directory = (items: DirectoryItem[], more = {}) => renderToStaticMarkup(createElement(IndoorDirectory, { title: 'John F. Kennedy International Airport', short: 'JFK', items, currentTerminal: 'Terminal 4', footer: 'x', loading: false, left: 0, onPick() {}, onClose() {}, ...more }))

describe('the directory panel', () => {
  it('has kinds and terminals to choose from in a long list only', () => {
    const many = [...Array(14).keys()].map((n) => item(n, n > 9 ? { category: 'food', terminal: 'Terminal 5' } : {}))
    expect(directory(many)).toContain('aria-label="Kinds of place"')
    expect(directory(many)).toMatch(/<option[^>]*>Terminal 5<\/option>/)
    expect(directory(many.slice(0, 3))).not.toContain('Kinds of place')
  })
  it('says what is going on when it is empty', () => {
    expect(directory([], { loading: true })).toContain('Loading places')
    expect(directory([])).toContain('No places are mapped')
  })
  it('counts gates the way people do', () => {
    const html = directory([item(10), item(9)])
    expect(html.indexOf('>B9<')).toBeLessThan(html.indexOf('>B10<'))
  })
})

describe('the floor button', () => {
  it('names the floor, its purpose and the building', () => {
    const html = renderToStaticMarkup(createElement(IndoorFloorPicker, { floors: [{ id: 'a', label: '1' }, { id: 'b', label: '2', purpose: 'Gates Level' }], selected: 'b', building: 'JFK Terminal 4', buildingId: 't4', onPick() {} }))
    expect(html).toContain('aria-label="Floor 2, Gates Level, JFK Terminal 4. Show floors"')
    expect(html).toContain('aria-expanded="false"')
  })
})
