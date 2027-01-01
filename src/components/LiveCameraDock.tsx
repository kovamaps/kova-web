import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { crossOriginOf, lastFrame, loadFrame, viewsAt, type LiveCamera } from '../lib/liveCameras'
import { feedOf } from '../lib/liveFeeds'
import { Icon } from './Icon'
import type { LiveView } from './LiveCamerasLayer'

/** Tells the app how tall the dock is and where it stands, for what has to keep clear of it (styles.css). */
function useClearance(box: RefObject<HTMLElement | null>, left: number, state: string) {
  useLayoutEffect(() => {
    const el = box.current, app = el?.closest<HTMLElement>('.app')
    if (!el || !app) return
    app.style.setProperty('--live-left', `${left}px`)
    const measure = () => { app.style.setProperty('--live-height', `${el.offsetHeight}px`); app.style.setProperty('--live-width', `${(el.firstElementChild as HTMLElement | null)?.offsetWidth ?? 0}px`) }
    measure()
    const sized = new ResizeObserver(measure)
    sized.observe(el)
    if (el.firstElementChild) sized.observe(el.firstElementChild)
    return () => sized.disconnect()
  }, [box, left, state])
}

/** A camera's picture, loaded again every `seconds` while it is on screen. One at a time: the next load starts
 *  after the last one settles, so a slow picture never lands on a newer one. Paused while the tab is hidden.
 *  The last good picture stays through a dropped one, and one loaded less than `seconds` ago is shown again
 *  rather than asked for again, wherever it was shown. */
function usePicture(camera: LiveCamera, seconds: number, on = true): { src: string | null; failed: boolean } {
  const [state, setState] = useState<{ id: string; src: string | null; failed: boolean }>(() => ({ id: camera.id, src: null, failed: false, ...lastFrame(camera.id) }))
  const wanted = useRef(camera)
  wanted.current = camera
  useEffect(() => {
    if (!on) return
    let live = true, busy = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      clearTimeout(timer)
      if (!live || busy || document.visibilityState === 'hidden') return
      const had = lastFrame(camera.id), left = had ? had.at + seconds * 1000 - Date.now() : 0
      if (had) setState({ id: camera.id, src: had.src, failed: had.failed })
      if (left > 0) { timer = setTimeout(() => void load(), left); return }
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
      <button ref={ref} className="live-card" data-camera={camera.id} onClick={onOpen} onMouseEnter={() => onPoint(true)} onMouseLeave={() => onPoint(false)} onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) onPoint(true) }} onBlur={() => onPoint(false)} title={name} aria-label={`${name}${camera.view ? `, ${camera.view.toLowerCase()}` : ''}. Open its picture`}>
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
export function LiveCameraStrip({ view, along, folded, left, tight, from, onFold, onOpen, onPoint, onClose }: {
  view: LiveView; along: boolean; folded: boolean; left: number; tight: boolean
  /** The camera whose picture just closed: focus comes back to its card. */
  from: string | null
  onFold: (folded: boolean) => void; onOpen: (c: LiveCamera) => void; onPoint: (c: LiveCamera | null) => void; onClose: () => void
}) {
  const { shown, count, far, state } = view
  const list = useRef<HTMLUListElement>(null)
  const box = useRef<HTMLElement>(null)
  useClearance(box, left, `${folded}${shown.length > 0}`)
  const first = shown[0]?.camera.id
  useEffect(() => { if (list.current) list.current.scrollLeft = 0 }, [first])
  // The card that opened the picture is a new element now. Focus goes to it, unless something else has it.
  useEffect(() => {
    if (!from || (document.activeElement && document.activeElement !== document.body)) return
    const card = box.current?.querySelector<HTMLElement>(`[data-camera="${CSS.escape(from)}"]`) ?? box.current?.querySelector<HTMLElement>('button')
    card?.focus()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Folding takes the button that was pressed away: focus goes to the one that undoes it.
  const pressed = useRef(false)
  const fold = (v: boolean) => { pressed.current = true; onFold(v) }
  useEffect(() => { if (pressed.current) box.current?.querySelector<HTMLElement>(folded ? 'button' : 'header button')?.focus(); pressed.current = false }, [folded])
  const where = along ? 'on this drive' : 'in view'
  const status = state === 'loading' ? 'Looking for cameras…'
    : far ? (count ? `${count.toLocaleString('en-US')} ${where}. Zoom in for pictures` : 'Zoom in to see them')
    : count && along && shown.reduce((n, s) => n + s.views, 0) < count ? `First ${shown.length} of ${count.toLocaleString('en-US')} ${where}`
    : count ? (shown.length < count && !along ? `Nearest ${shown.length} of ${count.toLocaleString('en-US')}` : `${count} ${where}`)
    : state === 'missing' ? 'Could not be loaded. Trying again soon' : along ? 'None on this drive' : 'None here'
  if (folded) return (
    <div ref={box as RefObject<HTMLDivElement | null>} className="live-dock" data-state="pill">
      <button className="live-pill" onClick={() => fold(false)} aria-expanded={false}><Icon name="videocam" size={18} /> Live cameras{count > 0 && <span className="muted">{count.toLocaleString('en-US')}</span>}<Icon name="expand_less" size={18} /></button>
    </div>
  )
  // What a licence asks to be said is said wherever its pictures are.
  const feeds = [...new Set(shown.map((s) => feedOf(s.camera.feed)))]
  const plain = feeds.filter((f) => !f.credit).map((f) => f.by)
  const credits = [...(plain.length ? [`Pictures: ${plain.join(', ')}`] : []), ...feeds.flatMap((f) => f.credit ?? [])].join(' ')
  return (
    <section ref={box} className={'live-dock' + (tight ? ' tight' : '')} data-state={shown.length ? 'strip' : 'pill'} aria-label="Live traffic cameras">
      <div className="live-strip">
        <header>
          <Icon name="videocam" size={18} />
          <strong>Live cameras</strong>
          <span className="muted small" aria-live="polite">{status}</span>
          {shown.length > 0 && <button onClick={() => fold(true)} aria-label="Fold the pictures away" title="Fold away"><Icon name="expand_more" size={20} /></button>}
          <button onClick={onClose} aria-label="Turn live cameras off" title="Turn off"><Icon name="close" size={18} /></button>
        </header>
        {shown.length > 0 && (
          <>
            <ul ref={list}>{shown.map(({ camera, views }) => <Card key={camera.id} camera={camera} views={views} onOpen={() => onOpen(camera)} onPoint={(on) => onPoint(on ? camera : null)} />)}</ul>
            <footer>{credits}</footer>
          </>
        )}
      </div>
    </section>
  )
}

/** One camera's picture, docked at the map's foot. The map beside it stays free to move and tap. */
export function LiveCameraPicture({ camera, view, left, tight, strip, onOpen, onClose }: {
  camera: LiveCamera; view: LiveView; left: number; /** It takes all the width there is. */ tight: boolean
  /** Whether closing it leads back to the strip. */
  strip: boolean
  onOpen: (c: LiveCamera) => void; onClose: () => void
}) {
  const feed = feedOf(camera.feed)
  const { src, failed } = usePicture(camera, feed.refresh)
  const box = useRef<HTMLElement>(null)
  useClearance(box, left, 'picture')
  const close = useRef(onClose)
  close.current = onClose
  // Focus goes to the picture's panel, and back where it was after (to its card, LiveCameraStrip sees to); the map is not shut off behind it.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    box.current?.focus({ preventScroll: true })
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current() }
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('keydown', key); if (opener?.isConnected) opener.focus({ preventScroll: true }) }
  }, [])
  // The button for the next camera goes with the last one, and focus with it: back to the panel.
  useEffect(() => { if (document.activeElement === document.body) box.current?.focus({ preventScroll: true }) }, [camera.id])
  const ways = viewsAt(camera, [...new Map([camera, ...view.all, ...view.dots].map((c) => [c.id, c])).values()])
  const at = view.shown.findIndex((s) => ways.some((w) => w.id === s.camera.id))
  const step = (by: number) => view.shown[at + by]?.camera
  const name = camera.name ?? 'Traffic camera'
  const quick = feed.refresh < 10
  return (
    <section ref={box} className={'live-dock' + (tight ? ' tight' : '')} data-state="picture" role="dialog" aria-label={`Traffic camera: ${name}`} tabIndex={-1}>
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
