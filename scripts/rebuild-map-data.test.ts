// What a rebuild does when an answer it needs could not be had: the real scripts, in a copy of the project
// with small answers, so nothing published is touched.
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

let root: string
const put = (path: string, value: unknown) => writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value))
const get = (path: string) => readFileSync(join(root, path), 'utf8')
const run = (cmd: string, args: string[], env: Record<string, string> = {}) => {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } })
  return { status: r.status, said: r.stdout + r.stderr }
}
const build = (script: string) => run(process.execPath, ['node_modules/vite-node/vite-node.mjs', `scripts/${script}.ts`, 'answers'])

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kova-rebuild-'))
  for (const d of ['scripts', 'src/lib']) cpSync(d, join(root, d), { recursive: true })
  for (const d of ['answers', 'bin', 'public/cameras', 'public/transit']) mkdirSync(join(root, d), { recursive: true })
  symlinkSync(join(process.cwd(), 'node_modules'), join(root, 'node_modules'))
  put('package.json', { type: 'module' })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('a rebuild with an answer missing', () => {
  it('without the countries\' outlines, keeps every published camera file and ends with 2', () => {
    const tile = JSON.stringify({ cameras: [[4070000, -7400000, 0, 0, -1, 'Here', 0]] }), index = JSON.stringify({ osmBase: '2026-12-20T00:00:00Z', tiles: { '8_-15': 1 } })
    put('public/cameras/8_-15.json', tile); put('public/cameras/index.json', index)
    const corners = get('scripts/nyc-corners.txt')
    for (const f of ['nyc-speed', 'nyc-red', 'nyc-streets']) put(`answers/${f}.json`, [])
    const { status, said } = build('build-road-cameras')
    expect(status, said).toBe(2)
    expect(said).toContain('countries.json: not fetched')
    expect([get('public/cameras/8_-15.json'), get('public/cameras/index.json'), get('scripts/nyc-corners.txt')]).toEqual([tile, index, corners])
  }, 30_000)

  it('without the MTA\'s stations, keeps New York\'s file, builds the cities after it and the index, and ends with 2', () => {
    const box = [40, -75, 41, -73]
    put('scripts/transit-cities.json', [{ id: 'newyork', name: 'New York', box }, { id: 'boston', name: 'Boston', box }])
    const answer = { osm3s: { timestamp_osm_base: '2026-12-24T00:00:00Z' }, elements: [
      { type: 'way', id: 1, geometry: [{ lat: 40.5, lon: -74 }, { lat: 40.52, lon: -74 }] },
      { type: 'relation', id: 2, tags: { type: 'route', route: 'subway', ref: 'Red', colour: '#da291c' }, members: [{ type: 'way', ref: 1, role: '' }] },
    ] }
    put('answers/tr-newyork.json', answer); put('answers/tr-boston.json', answer)
    put('public/transit/newyork.json', 'as published')
    const short = build('build-transit')
    expect(short.status, short.said).toBe(2)
    expect(get('public/transit/newyork.json')).toBe('as published')
    expect(JSON.parse(get('public/transit/boston.json')).lines).toHaveLength(1)
    expect(JSON.parse(get('public/transit/index.json')).cities.map((c: { id: string }) => c.id)).toEqual(['newyork', 'boston'])
    put('answers/mta-stations.json', [])
    const whole = build('build-transit')
    expect(whole.status, whole.said).toBe(0)
    expect(JSON.parse(get('public/transit/newyork.json')).lines).toHaveLength(1)
  }, 30_000)

  it('goes on to the other parts when a builder fell short, and stops when one failed', () => {
    const stub = (name: string, body: string) => { put(`bin/${name}`, `#!/bin/sh\n${body}\n`); chmodSync(join(root, 'bin', name), 0o755) }
    const rebuild = (fetched: number, transit: number) => {
      rmSync(join(root, 'ran'), { force: true })
      stub('node', `exit ${fetched}`)
      stub('npx', `echo "$2" >> ran\ncase "$2" in *build-transit*) exit ${transit} ;; esac`)
      const { status } = run('bash', ['scripts/rebuild-map-data.sh', 'cameras', 'transit', 'buses'], { PATH: `${join(root, 'bin')}:${process.env.PATH}`, MAP_DATA: join(root, 'answers') })
      return { status, ran: existsSync(join(root, 'ran')) ? get('ran').trim().split('\n').map((x) => x.replace(/^scripts\/build-|\.ts$/g, '')) : [] }
    }
    const all = ['road-cameras', 'transit', 'buses', 'run']
    expect(rebuild(0, 0)).toEqual({ status: 0, ran: all })
    expect(rebuild(2, 2)).toEqual({ status: 2, ran: all })
    expect(rebuild(0, 2)).toEqual({ status: 2, ran: all })
    expect(rebuild(0, 1)).toEqual({ status: 1, ran: ['road-cameras', 'transit'] })
  }, 30_000)
})
