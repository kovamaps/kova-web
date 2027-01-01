import { useEffect, useRef, useState } from 'react'
import { crossOriginOf, loadFrame, viewsAt, type LiveCamera } from '../lib/liveCameras'
import { feedOf } from '../lib/liveFeeds'
import { Icon } from './Icon'
import type { LiveView } from './LiveCamerasLayer'

/** A camera's picture, loaded again every `seconds` while it is on screen. One at a time: the next load starts
 *  after the last one settles, so a slow picture never lands on a newer one. Paused while the tab is hidden.
 *  The last good picture stays through a dropped one. */
function usePicture(camera: LiveCamera, seconds: number, on = true): { src: string | null; failed: boolean } {
  const [state, setState] = useState<{ id: string; src: string | null; failed: boolean }>({ id: camera.id, src: null, failed: false })
  const wanted = useRef(camera)
  wanted.current = camera
  useEffect(() => {
    if (!on) return
    let live = true, busy = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      clearTimeout(timer)
      if (!live || busy || document.visibilityState === 'hidden') return
      busy = true
      const src = await loadFrame(wanted.current).catch(() => null)
      busy = false
      if (!live) return
      setState((s) => ({ id: camera.id, src: src ?? (s.id === camera.id ? s.src : null), failed: !src }))
      timer = setTimeout(() => void load(), seconds * 1000)
    }
    const visibility = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', visibility)
    void load()
    return () => { live = false; clearTimeout(timer); document.removeEventListener('visibilitychange', visibility) }
  }, [camera.id, seconds, on])
  return state.id === camera.id ? state : { src: null, failed: false }
}

function Card({ camera, views, onOpen, onPoint }: { camera: LiveCamera; views: number; onOpen: () => void; onPoint: (on: boolean) => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  // Only the cards scrolled into the strip ask an agency for anything.
  const [near, setNear] = useState(false)
  useEffect(() => {
    const seen = new IntersectionObserver((es) => setNear(es[es.length - 1].isIntersecting), { rootMargin: '0px 60px' })
    seen.observe(ref.current!)
    return () => seen.disconnect()
  }, [])
  const { src, failed } = usePicture(camera, Math.max(90, feedOf(camera.feed).refresh), near)
  const name = camera.name ?? 'Traffic camera'
  return (
    <li>
      <button ref={ref} className="live-card" onClick={onOpen} onMouseEnter={() => onPoint(true)} onMouseLeave={() => onPoint(false)} onFocus={() => onPoint(true)} onBlur={() => onPoint(false)} title={name} aria-label={`${name}${camera.view ? `, ${camera.view.toLowerCase()}` : ''}. Open its picture`}>
        <span className="live-thumb">
          {src ? <img src={src} crossOrigin={crossOriginOf(camera)} alt="" /> : <span className={'muted' + (failed ? '' : ' live-wait')}>{failed ? 'No picture now' : ''}</span>}
          {views > 1 && <span className="live-views">{views} views</span>}
        </span>
        <span className="live-name">{name}</span>
      </button>
    </li>
  )
}

/** The pictures nearest the middle of the map, or along a drive, in a strip at its foot. Folds to a small button. */
export function LiveCameraStrip({ view, along, folded, left, onFold, onOpen, onPoint, onClose }: {
  view: LiveView; along: boolean; folded: boolean; left: number
  onFold: (folded: boolean) => void; onOpen: (c: LiveCamera) => void; onPoint: (c: LiveCamera | null) => void; onClose: () => void
}) {
  const { shown, count, far, state } = view
  const list = useRef<HTMLUListElement>(null)
  const first = shown[0]?.camera.id
  useEffect(() => { if (list.current) list.current.scrollLeft = 0 }, [first])
  const where = along ? 'on this drive' : 'in view'
  const status = state === 'loading' ? 'Looking for cameras…'
    : far ? (count ? `${count.toLocaleString('en-US')} ${where}. Zoom in for pictures` : 'Zoom in to see them')
    : count ? (shown.length < count && !along ? `Nearest ${shown.length} of ${count.toLocaleString('en-US')}` : `${count} ${where}`)
    : state === 'missing' ? 'Could not be loaded. Trying again soon' : along ? 'None on this drive' : 'None here'
  if (folded) return (
    <div className="live-dock" data-state="pill" style={{ left }}>
      <button className="live-pill" onClick={() => onFold(false)} aria-expanded={false}><Icon name="videocam" size={18} /> Live cameras{count > 0 && <span className="muted">{count.toLocaleString('en-US')}</span>}<Icon name="expand_less" size={18} /></button>
    </div>
  )
  const by = [...new Set(shown.map((s) => feedOf(s.camera.feed).by))]
  return (
    <section className="live-dock" data-state={shown.length ? 'strip' : 'pill'} style={{ left }} aria-label="Live traffic cameras">
      <div className="live-strip">
        <header>
          <Icon name="videocam" size={18} />
          <strong>Live cameras</strong>
          <span className="muted small" aria-live="polite">{status}</span>
          {shown.length > 0 && <button onClick={() => onFold(true)} aria-label="Fold the pictures away" title="Fold away"><Icon name="expand_more" size={20} /></button>}
          <button onClick={onClose} aria-label="Turn live cameras off" title="Turn off"><Icon name="close" size={18} /></button>
        </header>
        {shown.length > 0 && (
          <>
            <ul ref={list}>{shown.map(({ camera, views }) => <Card key={camera.id} camera={camera} views={views} onOpen={() => onOpen(camera)} onPoint={(on) => onPoint(on ? camera : null)} />)}</ul>
            <footer>Pictures: {by.join(', ')}</footer>
          </>
        )}
      </div>
    </section>
  )
}

/** One camera's picture, docked at the map's foot. The map beside it stays free to move and tap. */
export function LiveCameraPicture({ camera, view, left, strip, onOpen, onClose }: {
  camera: LiveCamera; view: LiveView; left: number
  /** Whether closing it leads back to the strip. */
  strip: boolean
  onOpen: (c: LiveCamera) => void; onClose: () => void
}) {
  const feed = feedOf(camera.feed)
  const { src, failed } = usePicture(camera, feed.refresh)
  const box = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  // Focus goes to the picture's panel, and back where it was after; the map is not shut off behind it.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    box.current?.focus({ preventScroll: true })
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current() }
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('keydown', key); if (opener?.isConnected) opener.focus({ preventScroll: true }) }
  }, [])
  const ways = viewsAt(camera, view.all.length ? view.all : [camera])
  const at = view.shown.findIndex((s) => ways.some((w) => w.id === s.camera.id))
  const step = (by: number) => view.shown[at + by]?.camera
  const name = camera.name ?? 'Traffic camera'
  const quick = feed.refresh < 10
  return (
    <section ref={box} className="live-dock" data-state="picture" style={{ left }} role="dialog" aria-label={`Traffic camera: ${name}`} tabIndex={-1}>
      <header>
        <div>
          <strong title={name}>{name}</strong>
          <span className="muted small">{[camera.view, feed.by].filter(Boolean).join(' · ')}</span>
        </div>
        <button onClick={onClose} aria-label="Close" title={strip ? 'Back to the pictures' : 'Close'}><Icon name="close" size={18} /></button>
      </header>
      <div className="live-frame">
        {src ? <img src={src} crossOrigin={crossOriginOf(camera)} alt={`${quick ? 'Live' : 'Latest'} picture from ${name}`} /> : <span className={'small' + (failed ? '' : ' live-wait')}>{failed ? 'This camera has no picture right now' : 'Loading…'}</span>}
        {src && (quick || failed) && <span className={'webcam-live' + (failed ? ' paused' : '')} aria-hidden="true">{failed ? 'Paused' : 'Live'}</span>}
        {step(-1) && <button className="live-step back" onClick={() => onOpen(step(-1)!)} aria-label="Previous camera"><Icon name="chevron_left" /></button>}
        {at >= 0 && step(1) && <button className="live-step next" onClick={() => onOpen(step(1)!)} aria-label="Next camera"><Icon name="chevron_right" /></button>}
      </div>
      {ways.length > 1 && (
        <div className="live-ways" role="group" aria-label="Ways this camera looks">
          {ways.slice(0, 8).map((w, i) => <button key={w.id} className={w.id === camera.id ? 'on' : ''} aria-pressed={w.id === camera.id} onClick={() => onOpen(w)}>{w.view?.replace(/^Looking (.)/, (_, c: string) => c.toUpperCase()) ?? `View ${i + 1}`}</button>)}
        </div>
      )}
      <footer>
        <span aria-live="polite">{src && failed ? 'The camera is not answering. This is its last picture.' : `A new picture ${feed.every}.`}</span>{' '}
        {camera.feed === 'nyc' ? <>Pictures: <a href={feed.url} target="_blank" rel="noopener noreferrer">NYC DOT</a></> : (
          <>{'credit' in feed && feed.credit ? `${feed.credit} ` : `Pictures: ${feed.by}. `}<a href={feed.url} target="_blank" rel="noopener noreferrer">{feed.title}</a>, <a href={feed.licenceUrl} target="_blank" rel="noopener noreferrer">{feed.licence}</a></>
        )}
      </footer>
    </section>
  )
}
