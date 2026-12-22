import { roleLabel, type FavoritePatch } from '../lib/favorites'
import { useEffect, useRef, useState, type SyntheticEvent } from 'react'
import { lookupPlace, photoURL, type PlaceDetails, type PlaceReview } from '../lib/google'
import { chartBars, currentIndex, openLine, openSpans, splitDay } from '../lib/hours'
import { CATEGORY_LABELS, CATEGORY_ORDER, knownCategories, sortLoadedPhoto, type PhotoCategory } from '../lib/photoSorter'
import type { FavoritePlace, Place } from '../lib/types'
import { Icon } from './Icon'
import { PRICE, Stars } from './Stars'
import { VisiblePhoto } from './VisiblePhoto'

/** How old a place's details must be before a failing photo makes the panel fetch fresh photo names. */
export const PHOTO_NAMES_STALE_MS = 30 * 60_000

interface Props {
  place: Place
  favorite: FavoritePlace | undefined
  onDirections: () => void
  onToggleFavorite: () => void
  onEditFavorite: (patch: FavoritePatch) => void
  onNearby: (place: Place) => void
  onToast: (msg: string) => void
}

const COLORS = ['#0e809c', '#2b3fa0', '#ea4335', '#fbbc04', '#34a853', '#a142f4', '#ff6d01', '#5f6368']
const EMOJI = ['★', '🏠', '💼', '☕', '🍽️', '🛒', '🏋️', '🎓', '✈️', '🏥', '🌳', '❤️']
/** Reviews longer than this start folded. */
const LONG_REVIEW = 220

/** The week as rows: day, a bar over the day's open hours, and the hours in words. */
function WeekHours({ lines, today }: { lines: string[]; today: number }) {
  return (
    <table className="week">
      <tbody>
        {lines.map((line, i) => {
          const { day, hours } = splitDay(line)
          return (
            <tr key={line} className={i === today ? 'today' : ''} aria-current={i === today ? 'true' : undefined}>
              <th scope="row">{day}</th>
              <td className="week-chart" aria-hidden="true"><span>{chartBars(openSpans(hours) ?? []).map((b, j) => <i key={j} style={{ left: `${b.left}%`, width: `${b.width}%` }} />)}</span></td>
              <td>{hours}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Review({ r }: { r: PlaceReview }) {
  const [open, setOpen] = useState(false)
  const text = r.text?.text ?? ''
  const long = text.length > LONG_REVIEW
  const name = r.authorAttribution?.displayName ?? 'Anonymous'
  return (
    <li>
      <div className="review-head">
        {r.authorAttribution?.photoUri ? <img src={r.authorAttribution.photoUri} alt="" referrerPolicy="no-referrer" loading="lazy" /> : <span className="avatar" aria-hidden="true">{name[0]}</span>}
        <strong>{name}</strong>
        <span className="muted small">{r.relativePublishTimeDescription}</span>
        <Stars rating={r.rating} size={10} />
      </div>
      {text && <p className={long && !open ? 'folded' : ''}>{text}</p>}
      {long && <button className="link-plain small" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? 'Show less' : 'Read more'}</button>}
    </li>
  )
}

/** The Kova place card: one continuous sheet. Name and status first, then actions, photo, a
 *  labelled ledger of facts, menu, photos and reviews. Nothing is hidden behind a tab. */
export function PlacePanel(p: Props) {
  const { place, favorite } = p
  const [details, setDetails] = useState<PlaceDetails | null | 'loading'>('loading')
  const heroRef = useRef<HTMLElement>(null)
  const reviewsRef = useRef<HTMLElement>(null)
  const [showHours, setShowHours] = useState(false)
  const [editing, setEditing] = useState(false)
  const [photoIndex, setPhotoIndex] = useState(0)
  // The first photo waits until its frame is on screen; one the user picks loads at once.
  const [picked, setPicked] = useState(false)
  const [photoCats, setPhotoCats] = useState<Map<string, PhotoCategory | null>>(new Map())
  const [photoTab, setPhotoTab] = useState<PhotoCategory | null>(null)

  useEffect(() => {
    let cancelled = false
    setDetails('loading')
    setPhotoIndex(0)
    setPicked(false)
    setEditing(false)
    setShowHours(false)
    setPhotoCats(new Map())
    setPhotoTab(null)
    if (place.title === 'Dropped pin') {
      setDetails(null)
      return
    }
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10000)
    detailsAt.current = Date.now()
    namesRefreshed.current = false
    const refreshes = new AbortController() // a photo-name refresh belongs to this opening only
    opening.current = { gen: opening.current.gen + 1, refreshes }
    lookupPlace(place, controller.signal).then((d) => {
      if (cancelled) return
      detailsAt.current = Date.now() // the names' age counts from when they arrived
      setDetails(d)
    }).catch(() => !cancelled && setDetails(null)).finally(() => clearTimeout(timeout))
    return () => {
      cancelled = true
      clearTimeout(timeout)
      controller.abort()
      refreshes.abort()
    }
  }, [place])

  // Google's photo names expire. When a photo has failed and used up its retries on a panel
  // that has been open a while, fetch the place once more for fresh names (one Details call),
  // at most once per opening of the place. The browser can't see why an image failed, so the
  // age of the details stands in for "the names may have expired".
  const detailsAt = useRef(0)
  const namesRefreshed = useRef(false)
  // Each opening of a place (even of the same Place object again) gets its own generation; its
  // refresh is aborted when the place changes and ignored if another opening has started.
  const opening = useRef({ gen: 0, refreshes: new AbortController() })
  const refreshExpiredNames = () => {
    if (namesRefreshed.current || Date.now() - detailsAt.current < PHOTO_NAMES_STALE_MS) return
    namesRefreshed.current = true
    const { gen, refreshes } = opening.current
    const timeout = setTimeout(() => refreshes.abort(), 10_000) // as the first lookup; the opening's last refresh anyway
    lookupPlace(place, refreshes.signal).then((fresh) => {
      if (!fresh || opening.current.gen !== gen) return // the user has moved on
      detailsAt.current = Date.now()
      // New names: categories (kept by name) start over, so leave any category tab, and stay on
      // the same photo when it still exists.
      setPhotoTab(null)
      setPhotoIndex((i) => (i < (fresh.photos?.length ?? 0) ? i : 0))
      setPicked(false) // nobody asked for this reload: wait until the hero is on screen
      setDetails(fresh)
    }).catch(() => {}).finally(() => clearTimeout(timeout))
  }

  const d = details === 'loading' ? null : details
  const photos = d?.photos ?? []
  const name = favorite?.customTitle || d?.displayName?.text || place.title
  // A shared link has no address yet, only its coordinates, and those have their own row.
  const address = d?.formattedAddress || (/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(place.subtitle) ? '' : place.subtitle)
  const hours = d?.currentOpeningHours

  // Sort the photos into Menu / Food & drink / Atmosphere on this device, as iPhone does, but
  // only the ones this page has loaded anyway (hero, grid tiles on screen): no extra downloads.
  useEffect(() => {
    if (photos.length) setPhotoCats(knownCategories(photos))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d])
  const sortWhenLoaded = (name: string) => (e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget
    void sortLoadedPhoto(name, img).then((c) => {
      if (c !== undefined) setPhotoCats((m) => (m.get(name) === c ? m : new Map(m).set(name, c)))
    })
  }
  const inTab = (c: PhotoCategory) => photos.filter((ph) => photoCats.get(ph.name) === c)
  const menus = inTab('menu')
  const photoTabs = CATEGORY_ORDER.filter((c) => inTab(c).length > 0)
  const shownPhotos = photoTab ? inTab(photoTab) : photos
  const pickPhoto = (index: number) => { setPicked(true); setPhotoIndex(index) }
  const scrollTo = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  const showPhoto = (ph: (typeof photos)[number]) => {
    pickPhoto(photos.indexOf(ph))
    scrollTo(heroRef.current)
  }
  const o = openLine(hours?.openNow, hours?.weekdayDescriptions)
  const week = hours?.weekdayDescriptions ?? []
  const today = currentIndex(hours?.openNow, week) // the day whose hours apply now
  const category = d?.primaryTypeDisplayName?.text ?? (place.kind ? place.kind.replace(/_/g, ' ') : '')
  const price = d?.priceLevel ? PRICE[d.priceLevel] : undefined
  const reviews = d?.reviews ?? []
  const closure = d?.businessStatus === 'CLOSED_PERMANENTLY' ? 'Permanently closed' : d?.businessStatus === 'CLOSED_TEMPORARILY' ? 'Temporarily closed' : null
  const credit = photos[photoIndex]?.authorAttributions?.[0]?.displayName

  const share = async () => {
    const url = window.location.href
    try {
      if (navigator.share) await navigator.share({ title: name, url })
      else {
        await navigator.clipboard.writeText(url)
        p.onToast('Link copied')
      }
    } catch {
      /* cancelled */
    }
  }
  const sendToPhone = async () => {
    // Opens in the iPhone app when installed (universal link), otherwise in Safari.
    const url = window.location.href
    try {
      await navigator.clipboard.writeText(url)
      p.onToast('Link copied. Open it on your phone, or AirDrop it.')
    } catch {
      window.prompt('Copy this link', url)
    }
  }
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text)
      p.onToast(`${what} copied`)
    } catch {
      /* ignore */
    }
  }

  return (
    <article className="panel-body place">
      <header className="place-head">
        {(favorite?.emoji || roleLabel(favorite?.role)) && (
          <div className="place-saved">
            {favorite?.emoji && <span className="title-emoji" style={{ background: favorite.colorHex ?? undefined }}>{favorite.emoji}</span>}
            {roleLabel(favorite?.role) && <span className="favorite-role">{roleLabel(favorite?.role)}</span>}
          </div>
        )}
        <h1>{name}</h1>
        {(category || price) && (
          <p className="place-kind">{category && <span>{category}</span>}{price && <span role="img" aria-label={`Price level ${price.length} of 4`}>{price}</span>}</p>
        )}
        {(d?.rating !== undefined || closure || o.open !== undefined) && (
          <div className="place-facts">
            {closure ? <span className="status closed">{closure}</span>
              : o.open !== undefined && <span className={'status ' + (o.open ? 'open' : 'closed')}>{o.open ? 'Open' : 'Closed'}{o.text && <span className="status-more">{o.text}</span>}</span>}
            {d?.rating !== undefined && (
              <button className="rating" onClick={() => scrollTo(reviewsRef.current)}>
                <strong>{d.rating.toFixed(1)}</strong><Stars rating={d.rating} />
                {d.userRatingCount !== undefined && <span className="rating-count">{d.userRatingCount.toLocaleString()} reviews</span>}
              </button>
            )}
          </div>
        )}
      </header>

      <div className="actions">
        <button className="btn primary" onClick={p.onDirections}><Icon name="directions" fill size={20} />Directions</button>
        <button className={'btn' + (favorite ? ' on' : '')} onClick={p.onToggleFavorite}><Icon name="bookmark" fill={!!favorite} size={20} />{favorite ? 'Saved' : 'Save'}</button>
        <div className="actions-more">
          <button onClick={() => p.onNearby(place)}><Icon name="radar" size={18} />Nearby</button>
          <button onClick={sendToPhone}><Icon name="send_to_mobile" size={18} />Send to phone</button>
          <button onClick={share}><Icon name="share" size={18} />Share</button>
        </div>
      </div>

      {favorite && (
        <div className="fav-edit-row">
          <button className="link-plain" aria-expanded={editing} onClick={() => setEditing((e) => !e)}><Icon name="edit" size={16} /> {editing ? 'Done editing' : 'Edit saved place'}</button>
          {editing && (
            <div className="fav-editor">
              <fieldset className="favorite-role-picker">
                <legend>Use this place as</legend>
                <div className="favorite-role-options">
                  {([null, 'home', 'work'] as const).map((role) => (
                    <label key={role ?? 'none'}>
                      <input type="radio" name="favorite-role" checked={role === null ? !roleLabel(favorite.role) : favorite.role === role} onChange={() => p.onEditFavorite({ role })} />
                      {roleLabel(role) ?? 'Other'}
                    </label>
                  ))}
                </div>
                <p className="muted small">One Home and one Work. Choosing either moves it from your previous saved place.</p>
              </fieldset>
              <label>Name<input value={favorite.customTitle ?? ''} placeholder={place.title} onChange={(e) => p.onEditFavorite({ customTitle: e.target.value || null })} /></label>
              <div className="swatches" role="radiogroup" aria-label="Colour">
                {COLORS.map((c) => (
                  <button key={c} role="radio" aria-checked={(favorite.colorHex ?? '#0e809c') === c} className={(favorite.colorHex ?? '#0e809c') === c ? 'on' : ''} style={{ background: c }} onClick={() => p.onEditFavorite({ colorHex: c })} aria-label={c} />
                ))}
              </div>
              <div className="swatches" role="radiogroup" aria-label="Icon">
                {EMOJI.map((e) => (
                  <button key={e} role="radio" aria-checked={(favorite.emoji ?? '★') === e} className={'glyph ' + ((favorite.emoji ?? '★') === e ? 'on' : '')} onClick={() => p.onEditFavorite({ emoji: e })}>{e}</button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {details === 'loading' ? (
        <div className="hero skeleton" />
      ) : photos.length > 0 ? (
        <figure className="hero" ref={heroRef}>
          {/* One VisiblePhoto per hero photo (keyed by it), so its load mode, CORS fallback, timed
              retries and retry tokens belong to that photo alone and never carry over to the next. */}
          <VisiblePhoto key={photos[photoIndex].name} eager={picked} src={photoURL(photos[photoIndex], 800)} alt={name}
            crossOrigin="anonymous" onLoad={sortWhenLoaded(photos[photoIndex].name)} onGiveUp={refreshExpiredNames}
            whenMissing={<div className="photo-unavailable"><Icon name="location_on" />Photo unavailable</div>} />
          <figcaption>
            <span className="hero-credit">{credit && `Photo by ${credit}`}</span>
            {photos.length > 1 && (
              <span className="hero-nav">
                <button aria-label="Previous photo" onClick={() => pickPhoto((photoIndex - 1 + photos.length) % photos.length)}><Icon name="chevron_left" size={20} /></button>
                <span className="mono">{photoIndex + 1}/{photos.length}</span>
                <button aria-label="Next photo" onClick={() => pickPhoto((photoIndex + 1) % photos.length)}><Icon name="chevron_right" size={20} /></button>
              </span>
            )}
          </figcaption>
        </figure>
      ) : null}

      {d?.editorialSummary && <p className="summary">{d.editorialSummary.text}</p>}

      <ul className="ledger" aria-label="Details">
        {hours && (
          <li className="hours-row">
            {week.length ? (
              <button onClick={() => setShowHours((v) => !v)} aria-expanded={showHours}>
                <span className="ledger-label">Hours</span>
                <span className="ledger-value">{o.open === undefined ? 'Hours available; current status unknown' : splitDay(week[today] ?? '').hours || 'See the week'}</span>
                <Icon name={showHours ? 'expand_less' : 'expand_more'} size={20} />
              </button>
            ) : <div><span className="ledger-label">Hours</span><span className="ledger-value muted">{o.open === undefined ? 'Hours not provided' : o.open ? 'Open now' : 'Closed now'}</span></div>}
            {showHours && week.length > 0 && <WeekHours lines={week} today={today} />}
          </li>
        )}
        {address && (
          <li><button onClick={() => copy(address, 'Address')} title="Copy address"><span className="ledger-label">Address</span><span className="ledger-value">{address}</span><Icon name="content_copy" size={18} /></button></li>
        )}
        {d?.internationalPhoneNumber && (
          <li><a href={`tel:${d.internationalPhoneNumber.replace(/\s/g, '')}`}><span className="ledger-label">Phone</span><span className="ledger-value tnum">{d.internationalPhoneNumber}</span><Icon name="call" size={18} /></a></li>
        )}
        {d?.websiteUri && (
          <li><a href={d.websiteUri} target="_blank" rel="noreferrer"><span className="ledger-label">Website</span><span className="ledger-value">{new URL(d.websiteUri).hostname.replace(/^www\./, '')}</span><Icon name="open_in_new" size={18} /></a></li>
        )}
        <li><button onClick={() => copy(`${place.latitude.toFixed(6)}, ${place.longitude.toFixed(6)}`, 'Coordinates')} title="Copy coordinates"><span className="ledger-label">Position</span><span className="ledger-value mono">{place.latitude.toFixed(5)}, {place.longitude.toFixed(5)}</span><Icon name="content_copy" size={18} /></button></li>
      </ul>

      {menus.length > 0 && (
        <section className="place-section">
          <h2>Menu</h2>
          <div className="menu-shelf">
            {menus.map((ph, i) => (
              <button key={ph.name} aria-label={`Menu photo ${i + 1}`} onClick={() => showPhoto(ph)}>
                <VisiblePhoto key={ph.name} src={photoURL(ph, 200)} crossOrigin="anonymous" onGiveUp={refreshExpiredNames} />
              </button>
            ))}
          </div>
        </section>
      )}

      {photos.length > 1 && (
        <section className="place-section">
          <h2>Photos</h2>
          {photoTabs.length > 0 && (
            <div className="photo-tabs" role="group" aria-label="Photo categories">
              <button aria-pressed={photoTab === null} className={photoTab === null ? 'on' : ''} onClick={() => setPhotoTab(null)}>All</button>
              {photoTabs.map((c) => (
                <button key={c} aria-pressed={photoTab === c} className={photoTab === c ? 'on' : ''} onClick={() => setPhotoTab(c)}>{CATEGORY_LABELS[c]}</button>
              ))}
            </div>
          )}
          <div className="photo-grid">
            {shownPhotos.slice(0, 9).map((ph) => (
              <button key={ph.name} aria-label={`Show photo ${photos.indexOf(ph) + 1} of ${photos.length}`} aria-current={photos[photoIndex] === ph ? 'true' : undefined} onClick={() => showPhoto(ph)}>
                <VisiblePhoto key={ph.name} src={photoURL(ph, 200)} crossOrigin="anonymous" onLoad={sortWhenLoaded(ph.name)} onGiveUp={refreshExpiredNames} />
              </button>
            ))}
          </div>
        </section>
      )}

      {d && (
        <section className="place-section" ref={reviewsRef}>
          <h2>Reviews</h2>
          {d.rating !== undefined && (
            <div className="review-summary">
              <span className="big-rating">{d.rating.toFixed(1)}</span>
              <Stars rating={d.rating} size={16} />
              <span className="muted small">{d.userRatingCount !== undefined ? `${d.userRatingCount.toLocaleString()} reviews` : 'Review count unavailable'}</span>
            </div>
          )}
          {reviews.length > 0 ? <ul className="reviews">{reviews.map((r, i) => <Review key={i} r={r} />)}</ul> : <p className="muted">No reviews available for this place.</p>}
          {d.googleMapsUri && <a className="link-plain" href={d.googleMapsUri} target="_blank" rel="noreferrer">More reviews on Google <Icon name="open_in_new" size={16} /></a>}
        </section>
      )}

      <footer className="place-foot">
        {details === null && place.title !== 'Dropped pin' && <p>Limited place details here. Directions, saving and coordinate sharing are still available.</p>}
        {details !== 'loading' && <a className="link-plain" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.latitude},${place.longitude}`)}`} target="_blank" rel="noreferrer">Open this location in Google Maps <Icon name="open_in_new" size={16} /></a>}
        {d && <p>Place details and photos from Google.</p>}
      </footer>
    </article>
  )
}
