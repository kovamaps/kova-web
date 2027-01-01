import { placeOfFavorite, updateFavorite, type FavoritePatch } from './lib/favorites'
import type { User } from '@supabase/supabase-js'
import type { Map as MapboxMap } from 'mapbox-gl'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AccountButton } from './components/AccountButton'
import { CATEGORIES, CategoryChips } from './components/CategoryChips'
import { DirectionsPanel, type When } from './components/DirectionsPanel'
import { Icon } from './components/Icon'
import { SpeedLimitsLayer } from './components/SpeedLimitsLayer'
import { RoadCamerasLayer, useRouteCameras } from './components/RoadCamerasLayer'
import { CameraMapLayer } from './components/CameraMapLayer'
import { LiveCamerasLayer, bringClear, useLiveView } from './components/LiveCamerasLayer'
import { LiveCameraPicture, LiveCameraStrip } from './components/LiveCameraDock'
import type { LiveCamera } from './lib/liveCameras'
import { TransitLayer } from './components/TransitLayer'
import { TreeLayer } from './components/TreeLayer'
import { LayersControl } from './components/LayersControl'
import type { BaseMap, ResultPin } from './components/MapView'

// Mapbox GL is most of the JavaScript. Load it in parallel with the interface instead of before it.
import { MapBoundary } from './components/MapBoundary'

const MapView = lazy(() => import('./components/MapView').then((m) => ({ default: m.MapView })))
const IndoorLayer = lazy(() => import('./components/IndoorLayer').then((m) => ({ default: m.IndoorLayer })))
import { PlacePanel } from './components/PlacePanel'
import { Dock, type RailItem } from './components/Rail'
import { ResultsPanel } from './components/ResultsPanel'
import { RecentsPanel, SavedPanel } from './components/SavedPanel'
import { SearchCard } from './components/SearchCard'
import { useGeolocation } from './hooks/useGeolocation'
import { useRemoteControls } from './hooks/useRemoteControls'
import { AnnouncementBanner, Maintenance, MessageCard, UpdateNudge, UpdateRequired } from './components/RemoteGates'
import { allows } from './lib/remote'
import { isIndoorAmenity } from './lib/venues'
import { prefers3D, setPrefers3D } from './lib/mapStyle'
import { VERSION_LABEL } from './lib/version'
import { config } from './lib/config'
import { listPlaces, toPlace, type NearbyPlace } from './lib/google'
import { retrieve, reverseGeocode } from './lib/mapbox'
import { deleteReport, fetchReports, flagReport, type Bounds, type TrafficReport } from './lib/reports'
import { fetchRoutes } from './lib/routing'
import { supabase } from './lib/supabase'
import { fetchRemote, loadLocal, pushRemote, reconcile, saveLocal, type Snapshot } from './lib/sync'
import { newUUID, type Place, type RecentSearch, type Route, type TravelMode } from './lib/types'
import { decodeView, encodeView, type Stop } from './lib/url'

type View =
  | { kind: 'home' }
  | { kind: 'results'; query: string; label: string; back?: View }
  | { kind: 'place'; place: Place; back?: View }
  | { kind: 'directions'; stops: Stop[]; travel: TravelMode; back?: View }
  | { kind: 'saved' }
  | { kind: 'recents' }

const PANEL_WIDTH = 408
const EDGE = 16
const samePoint = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) =>
  Math.abs(a.latitude - b.latitude) < 1e-5 && Math.abs(a.longitude - b.longitude) < 1e-5

function viewFromURL(): View {
  const v = decodeView(window.location.search)
  if (v.directions) return { kind: 'directions', stops: v.directions.stops, travel: v.directions.mode }
  if (v.search) return { kind: 'results', query: v.search, label: v.search }
  if (v.place) return { kind: 'place', place: v.place }
  return { kind: 'home' }
}

function usePrefersDark() {
  const [dark, setDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false)
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    const on = (e: MediaQueryListEvent) => setDark(e.matches)
    mq?.addEventListener('change', on)
    return () => mq?.removeEventListener('change', on)
  }, [])
  return dark
}

/** Whether a map layer was left on, on this browser. */
const layerOn = (name: string, fallback: boolean) => { try { const v = localStorage.getItem(`kova.layer.${name}`); return v === null ? fallback : v === '1' } catch { return fallback } }
const keepLayer = (name: string, on: boolean) => { try { localStorage.setItem(`kova.layer.${name}`, on ? '1' : '0') } catch { /* optional */ } }

/** Close enough to see a place; inside an airport, close enough for its floor plan. */
const placeZoom = (place: Place) => (place.indoor || isIndoorAmenity(place) ? 18 : 16)

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot>(() => loadLocal())
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'error'>('idle')
  const [view, setView] = useState<View>(viewFromURL)
  const [collapsed, setCollapsed] = useState(false)
  const [query, setQuery] = useState(() => {
    const v = viewFromURL()
    return v.kind === 'results' ? v.query : v.kind === 'place' ? v.place.title : ''
  })
  const [results, setResults] = useState<NearbyPlace[] | 'loading' | 'error'>([])
  const [hovered, setHovered] = useState<string | null>(null)
  const [routes, setRoutes] = useState<Route[]>([])
  const [selectedRoute, setSelectedRoute] = useState(0)
  const [routeBusy, setRouteBusy] = useState(false)
  const [routeError, setRouteError] = useState<string | null>(null)
  /** The live camera whose picture is open, and the one pointed at in the strip. */
  const [webcam, setWebcam] = useState<LiveCamera | null>(null)
  const [pointed, setPointed] = useState<LiveCamera | null>(null)
  const [modeTimes, setModeTimes] = useState<Partial<Record<TravelMode, number>>>({})
  const [when, setWhen] = useState<When>({ kind: 'now' })
  const [base, setBase] = useState<BaseMap>('default')
  const [traffic, setTraffic] = useState(false)
  const [speedLimits, setSpeedLimits] = useState(false)
  const [transitMap, setTransitMap] = useState(() => layerOn('transit', false))
  const [cameraMap, setCameraMap] = useState(() => layerOn('cameras', false))
  const [liveMap, setLiveMap] = useState(() => layerOn('live', false))
  const [liveFolded, setLiveFolded] = useState(() => window.innerWidth < 760)
  const [showReports, setShowReports] = useState(true)
  const [reports, setReports] = useState<TrafficReport[]>([])
  const [camera, setCamera] = useState<{ bounds: Bounds; center: { latitude: number; longitude: number }; zoom: number } | null>(null)
  const [flyTo, setFlyTo] = useState<{ latitude: number; longitude: number; zoom?: number } | null>(() => {
    const v = viewFromURL()
    return v.kind === 'place' ? { latitude: v.place.latitude, longitude: v.place.longitude, zoom: placeZoom(v.place) } : null
  })
  const [reveal, setReveal] = useState<Place | null>(null)
  const [fitTo, setFitTo] = useState<Bounds | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [mapInstance, setMapInstance] = useState<MapboxMap | null>(null)
  /** The bottom of the right edge's column, where the compass and floor button go. */
  const [rail, setRail] = useState<HTMLElement | null>(null)
  const [is3D, setIs3D] = useState(prefers3D)
  const [width, setWidth] = useState(() => window.innerWidth)
  const isNarrow = width < 760
  const dark = usePrefersDark()
  const remote = useRemoteControls(user?.id ?? null)
  const can = (f: Parameters<typeof allows>[1]) => allows(remote.config, f)
  const syncOn = can('sync')
  const reportsOn = can('trafficReports')
  const indoorOn = can('indoorMaps')
  const speedOn = can('speedLimits')
  const trafficOn = can('trafficColoring')
  const transitOn = can('transit')
  const voiceOn = can('voiceGuidance')
  const placeLabelsOn = can('placeLabels')
  const ruralOn = can('ruralDetail')
  const treesOn = can('mapTrees')
  const camerasOn = can('mapCameras')
  // Tower's switch for toll points and live cameras. By its contract maintenance doesn't change it.
  const tollsOn = remote.config.features.tollTrafficCameras
  const liveOn = camerasOn && tollsOn
  useEffect(() => {
    if (!voiceOn) window.speechSynthesis?.cancel()
  }, [voiceOn])
  const geo = useGeolocation()
  const pushTimer = useRef<number | null>(null)
  const syncIdentity = useRef<string | null>(null)
  syncIdentity.current = syncOn ? user?.id ?? null : null
  useEffect(() => () => {
    if (pushTimer.current !== null) window.clearTimeout(pushTimer.current)
    pushTimer.current = null
  }, [user?.id, syncOn])

  useEffect(() => {
    const on = () => setWidth(window.innerWidth)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])

  const notify = useCallback((msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 3200)
  }, [])

  // ---- URL <-> view
  useEffect(() => {
    const search = encodeView(
      view.kind === 'directions'
        ? { directions: { stops: view.stops.filter((s) => s.kind === 'me' || Number.isFinite(s.place.latitude)), mode: view.travel } }
        : view.kind === 'place' ? { place: view.place }
        : view.kind === 'results' ? { search: view.query }
        : {},
    )
    if (search !== window.location.search) history.pushState(null, '', window.location.pathname + search)
  }, [view])
  useEffect(() => {
    const onPop = () => {
      setRoutes([])
      const v = viewFromURL()
      setView(v)
      if (v.kind === 'place') setFlyTo({ latitude: v.place.latitude, longitude: v.place.longitude, zoom: isIndoorAmenity(v.place) ? 18 : undefined })
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // ---- auth + sync (same sync_snapshots row as the iPhone app)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      setUser(session?.user ?? null)
      // The OAuth redirect leaves "#" (or the token fragment) in the address bar; tidy it.
      if (window.location.href.endsWith('#') || window.location.hash.includes('access_token')) {
        history.replaceState(null, '', window.location.pathname + window.location.search)
      }
    })
    return () => sub.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!user || !syncOn) return
    let cancelled = false
    setSyncState('syncing')
    fetchRemote(user.id)
      .then(async (remote) => {
        if (cancelled) return
        const local = loadLocal()
        const merged = reconcile(local, remote)
        setSnapshot(merged)
        saveLocal(merged)
        if (merged === local && (!remote || local.updatedAt !== remote.updatedAt)) await pushRemote(user.id, local)
        setSyncState('idle')
      })
      .catch(() => !cancelled && setSyncState('error'))
    return () => { cancelled = true }
  }, [user, syncOn])
  const commit = useCallback((update: (s: Snapshot) => Partial<Snapshot>) => {
    setSnapshot((prev) => {
      const next: Snapshot = { ...prev, ...update(prev), updatedAt: new Date().toISOString() }
      saveLocal(next)
      if (user && syncOn) {
        if (pushTimer.current) window.clearTimeout(pushTimer.current)
        pushTimer.current = window.setTimeout(() => {
          pushTimer.current = null
          if (syncIdentity.current !== user.id) return
          setSyncState('syncing')
          pushRemote(user.id, next).then(() => setSyncState('idle')).catch(() => setSyncState('error'))
        }, 800)
      }
      return next
    })
  }, [user, syncOn])
  const addRecent = useCallback((place: Place) => {
    commit((s) => {
      const entry: RecentSearch = { id: newUUID(), title: place.title, subtitle: place.subtitle, latitude: place.latitude, longitude: place.longitude, date: new Date().toISOString() }
      return { recents: [entry, ...s.recents.filter((r) => !samePoint(r, place))].slice(0, 30) }
    })
  }, [commit])

  // ---- traffic reports (signed in only, per RLS)
  const reloadReports = useCallback(() => {
    if (!user || !camera || !showReports || !reportsOn || camera.zoom < 10) return setReports([])
    fetchReports(camera.bounds).then(setReports).catch(() => {})
  }, [user, camera, showReports, reportsOn])
  useEffect(() => {
    reloadReports()
    const t = window.setInterval(reloadReports, 60_000)
    return () => window.clearInterval(t)
  }, [reloadReports])

  // ---- navigation helpers
  const openPlace = useCallback((place: Place, opts: { back?: View; fly?: boolean } = {}) => {
    setRoutes([])
    setCollapsed(false)
    setView({ kind: 'place', place, back: opts.back })
    setQuery(place.title)
    // A place tapped on the map stays where it is, moved only from under its card.
    if (opts.fly === false) setReveal(place)
    else setFlyTo({ latitude: place.latitude, longitude: place.longitude, zoom: placeZoom(place) })
    // A restroom or a gate isn't somewhere to search for again.
    if (!isIndoorAmenity(place)) addRecent(place)
  }, [addRecent])

  const runSearch = useCallback((q: string, label = q) => {
    setRoutes([])
    setCollapsed(false)
    setQuery(label === q ? q : label)
    setView({ kind: 'results', query: q, label })
  }, [])

  // Results: fetch for the current map area when the query or (on first load) camera is known.
  const resultsQuery = view.kind === 'results' ? view.query : null
  const cameraReady = camera !== null
  useEffect(() => {
    if (!resultsQuery || !cameraReady || !camera) return
    let cancelled = false
    setResults('loading')
    const { bounds, center } = camera
    const radius = Math.min(30000, Math.max(500, ((bounds.north - bounds.south) * 111_320) / 2))
    listPlaces(resultsQuery, center, radius)
      .then((r) => {
        if (cancelled) return
        setResults(r)
        if (r.length) {
          const lats = r.map((p) => p.location.latitude), lngs = r.map((p) => p.location.longitude)
          setFitTo({ south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lngs), east: Math.max(...lngs) })
        }
      })
      .catch(() => !cancelled && setResults('error'))
    return () => { cancelled = true }
    // Only re-run when the query changes or the camera first becomes known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultsQuery, cameraReady])

  const resultPins: ResultPin[] = useMemo(
    () => (view.kind === 'results' && Array.isArray(results) ? results.map((r) => ({ id: r.id, place: toPlace(r), label: r.displayName?.text ?? '' })) : []),
    [view.kind, results],
  )

  const onMapClick = useCallback(async (latitude: number, longitude: number) => {
    if (view.kind === 'directions') return
    const pin: Place = { title: 'Dropped pin', subtitle: `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`, latitude, longitude }
    setCollapsed(false)
    setView({ kind: 'place', place: pin, back: view.kind === 'results' ? view : undefined })
    const named = await reverseGeocode(latitude, longitude)
    setView((v) => (v.kind === 'place' && v.place === pin ? { ...v, place: { ...named, title: named.title === 'Dropped pin' ? 'Dropped pin' : named.title } } : v))
  }, [view])

  // ---- favorites
  const favoriteOf = useCallback((p: Place | null) => (p ? snapshot.favorites.find((f) => samePoint(f, p)) : undefined), [snapshot.favorites])
  const toggleFavorite = (place: Place) => {
    const existing = favoriteOf(place)
    commit((s) => ({
      favorites: existing
        ? s.favorites.filter((f) => f.id !== existing.id)
        : [...s.favorites, { id: newUUID(), title: place.title, subtitle: place.subtitle, latitude: place.latitude, longitude: place.longitude, ...(isIndoorAmenity(place) && { facility: true }) }],
    }))
    notify(existing ? 'Removed from Saved' : user ? 'Saved. It will appear on your iPhone too.' : 'Saved on this device. Sign in to sync it.')
  }
  const editFavorite = (place: Place, patch: FavoritePatch) => {
    const existing = favoriteOf(place)
    if (!existing) return
    commit((s) => ({ favorites: updateFavorite(s.favorites, existing.id, patch) }))
  }

  // ---- directions
  const needsFix = view.kind === 'directions' && view.stops.some((s) => s.kind === 'me')
  // Cameras, tolls, lights and stop signs along the driving route shown, as on iPhone's drive.
  const routeCameras = useRouteCameras(view.kind === 'directions' ? routes[selectedRoute] ?? null : null, !remote.maintenance && !remote.updateRequired, tollsOn, liveOn)
  useEffect(() => {
    if (needsFix && !geo.fix && !geo.busy && !geo.error) geo.locate()
  }, [needsFix, geo])
  const resolvedStops: Place[] | null = useMemo(() => {
    if (view.kind !== 'directions') return null
    const out: Place[] = []
    for (const s of view.stops) {
      if (s.kind === 'me') {
        if (!geo.fix) return null
        out.push({ title: 'Your location', subtitle: '', latitude: geo.fix.latitude, longitude: geo.fix.longitude })
      } else {
        if (!Number.isFinite(s.place.latitude)) return null
        out.push(s.place)
      }
    }
    return out.length >= 2 ? out : null
  }, [view, geo.fix])
  const travel = view.kind === 'directions' ? view.travel : null
  useEffect(() => {
    if (!resolvedStops || !travel) return
    if (travel === 'transit' && !transitOn) {
      setRoutes([])
      setRouteBusy(false)
      setRouteError('Transit is paused right now')
      return
    }
    const controller = new AbortController()
    setRouteBusy(true)
    setRouteError(null)
    fetchRoutes(resolvedStops, travel, controller.signal, when, { speedLimits: speedOn, trafficColoring: trafficOn, transit: transitOn })
      .then((r) => {
        if (controller.signal.aborted) return
        setRoutes(r)
        setSelectedRoute(0)
        setModeTimes((t) => ({ ...t, [travel]: r[0].durationSeconds }))
      })
      .catch((e) => {
        if (controller.signal.aborted) return
        setRoutes([])
        setRouteError((e as Error).message)
      })
      .finally(() => !controller.signal.aborted && setRouteBusy(false))
    return () => controller.abort()
  }, [resolvedStops, travel, when, speedOn, trafficOn, transitOn])
  // Times under each mode icon, like Google's mode row.
  useEffect(() => {
    if (!resolvedStops) return setModeTimes({})
    const controller = new AbortController()
    setModeTimes({})
    const modes: TravelMode[] = resolvedStops.length === 2 ? ['driving', 'transit', 'walking', 'cycling'] : ['driving', 'walking', 'cycling']
    for (const m of modes.filter((m) => m !== 'transit' || transitOn)) {
      fetchRoutes(resolvedStops, m, controller.signal, when, { speedLimits: speedOn, trafficColoring: trafficOn, transit: transitOn })
        .then((r) => !controller.signal.aborted && setModeTimes((t) => ({ ...t, [m]: r[0].durationSeconds })))
        .catch(() => {})
    }
    return () => controller.abort()
  }, [resolvedStops, when, speedOn, trafficOn, transitOn])

  const startDirections = (to?: Place) => {
    setCollapsed(false)
    const back = view.kind === 'home' ? undefined : view
    const dest: Stop = to ? { kind: 'place', place: to } : { kind: 'place', place: { title: '', subtitle: '', latitude: NaN, longitude: NaN } }
    setView({ kind: 'directions', stops: [{ kind: 'me' }, dest], travel: 'driving', back })
  }

  const closePanel = () => {
    setRoutes([])
    setQuery('')
    setView({ kind: 'home' })
  }
  const goBack = () => {
    setRoutes([])
    const back = 'back' in view ? view.back : undefined
    if (back) {
      setView(back)
      setQuery(back.kind === 'results' ? back.label : back.kind === 'place' ? back.place.title : '')
    } else closePanel()
  }

  // Esc closes like Google Maps.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && view.kind !== 'home' && document.activeElement?.tagName !== 'INPUT') goBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    if (geo.fix && view.kind === 'home') setFlyTo({ latitude: geo.fix.latitude, longitude: geo.fix.longitude, zoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo.fix])

  const panelOpen = view.kind !== 'home' && !collapsed
  // Which place, search or route is open; a dropped pin getting its name is still the same one.
  const opened = view.kind === 'home' ? null : view.kind === 'place' ? `${view.place.latitude},${view.place.longitude}` : view.kind === 'results' ? view.query : view.kind
  const leftInset = isNarrow ? 0 : (panelOpen ? EDGE + PANEL_WIDTH : 0)
  // Live cameras: along a drive's route in its order, and elsewhere those nearest the middle of the map.
  // A picture opened from a drive's list brings the drive's others with it.
  const drive = view.kind === 'directions' && routeCameras.active ? routeCameras.webcams : null
  const liveReady = liveOn && !remote.maintenance && !remote.updateRequired
  const liveShows = liveReady && liveMap
  // Turned off in Tower: an open picture goes too.
  useEffect(() => { if (!liveReady) setWebcam(null) }, [liveReady])
  const liveView = useLiveView(mapInstance, liveShows || (webcam !== null && drive !== null), drive, routeCameras.webcamState, leftInset, !isNarrow && !liveFolded ? 190 : 0, webcam !== null)
  const besideLayers = (isNarrow ? 8 : leftInset + 16) + (isNarrow ? 72 : 92)
  // A picture needs 376 px, and a strip is little use under that.
  const tight = !isNarrow && width - besideLayers < 400
  const edge = isNarrow ? 8 : leftInset + 16
  const pill = liveFolded || !liveView.shown.length
  const closedCamera = useRef<string | null>(null)
  const openWebcam = useCallback((c: LiveCamera) => { closedCamera.current = c.id; setPointed(null); setWebcam(c) }, [])
  const closeWebcam = useCallback(() => setWebcam(null), [])
  const toggleLive = (v: boolean) => { closedCamera.current = null; setLiveMap(v); keepLayer('live', v); setWebcam(null); if (v) setLiveFolded(isNarrow) }
  useEffect(() => { if (webcam && mapInstance) bringClear(mapInstance, webcam, leftInset) }, [webcam, mapInstance]) // eslint-disable-line react-hooks/exhaustive-deps
  const selected = view.kind === 'place' ? view.place : null
  const directionsError = routeError ?? (needsFix && !geo.fix && !geo.busy ? geo.error ?? 'Allow location access, or choose a starting point.' : null)
  const activeChip = view.kind === 'results' ? CATEGORIES.find((c) => c.query === view.query)?.label ?? null : null

  return (
    <div className={'app' + (panelOpen ? ' panel-open' : '') + (view.kind === 'directions' ? ' directions-mode' : '')}>
      <MapBoundary
        onFail={() => {
          // No map means no camera; search around the user's position, or midtown Manhattan like the map's start.
          const c = geo.fix ?? { latitude: 40.7484, longitude: -73.9857 }
          setCamera((cur) => cur ?? { center: c, zoom: 13, bounds: { south: c.latitude - 0.04, north: c.latitude + 0.04, west: c.longitude - 0.06, east: c.longitude + 0.06 } })
        }}
      >
      <Suspense fallback={<div className="map map-loading" aria-hidden />}>
      <MapView
        base={base}
        dark={dark}
        traffic={traffic && trafficOn} trafficColoring={trafficOn}
        ruralDetail={ruralOn} placeLabels={placeLabelsOn}
        selected={selected}
        results={resultPins}
        hoveredResult={hovered}
        favorites={snapshot.favorites}
        routes={routes}
        selectedRoute={selectedRoute}
        stops={view.kind === 'directions' ? resolvedStops ?? [] : []}
        user={geo.fix}
        reports={showReports ? reports : []}
        currentUserID={user?.id ?? null}
        flyTo={flyTo}
        reveal={reveal}
        fitTo={fitTo}
        leftInset={leftInset}
        onSelectRoute={setSelectedRoute}
        onReportDelete={(id) => deleteReport(id).then(reloadReports).catch(() => notify('Could not remove the report.'))}
        onReportFlag={(id) => user && flagReport(id, user.id).then(() => { notify('Thanks, flagged.'); reloadReports() }).catch(() => notify('Already flagged, or not allowed.'))}
        onMoveEnd={(bounds, center, zoom) => setCamera({ bounds, center, zoom })}
        onMapClick={onMapClick}
        onPoiClick={(p) => openPlace(p, { back: view.kind === 'results' ? view : undefined, fly: false })}
        onResultClick={(id) => {
          const r = Array.isArray(results) ? results.find((x) => x.id === id) : undefined
          if (r && view.kind === 'results') openPlace(toPlace(r), { back: view, fly: false })
        }}
        onReady={setMapInstance}
      />
      {mapInstance && <TreeLayer map={mapInstance} enabled={treesOn && base !== 'satellite' && !remote.maintenance && !remote.updateRequired} />}
      {mapInstance && <TransitLayer map={mapInstance} enabled={transitMap && transitOn && !remote.maintenance && !remote.updateRequired} dark={dark && base !== 'satellite'} onOpenPlace={(p) => openPlace(p, { fly: false })} />}
      {mapInstance && <RoadCamerasLayer map={mapInstance} data={routeCameras} />}
      {mapInstance && <LiveCamerasLayer map={mapInstance} view={liveView} chosen={webcam ?? (liveView.shown.some((x) => x.camera.id === pointed?.id) ? pointed : null)} dark={dark && base !== 'satellite'} onOpen={openWebcam} />}
      {/* A drive marks its own cameras, and only those. */}
      {mapInstance && <CameraMapLayer map={mapInstance} enabled={cameraMap && camerasOn && view.kind !== 'directions' && !remote.maintenance && !remote.updateRequired} dark={dark && base !== 'satellite'} />}
      {mapInstance && <SpeedLimitsLayer map={mapInstance} enabled={speedLimits && speedOn && !remote.maintenance && !remote.updateRequired} />}
      {mapInstance && <IndoorLayer map={mapInstance} rail={rail} enabled={indoorOn} inset={leftInset} opened={opened} onOpenPlace={(p) => openPlace(p, { fly: false })} placeLabels={placeLabelsOn} satellite={base === 'satellite'} dark={dark && base !== 'satellite'} left={(isNarrow ? 8 : leftInset + 16) + (isNarrow ? 72 : 92)} />}
      </Suspense>
      </MapBoundary>


      {view.kind !== 'directions' && (
        <div className="search-wrap" style={{ left: isNarrow ? 8 : EDGE + 16 }}>
          <SearchCard
            value={query}
            near={camera?.center ?? geo.fix}
            favorites={snapshot.favorites}
            recents={snapshot.recents}
            showClose={view.kind !== 'home'}
            onValue={setQuery}
            onSuggestion={async (s) => {
              if (s.kind === 'category') return runSearch(s.name)
              try { openPlace(await retrieve(s)) } catch { notify('Could not open that place.') }
            }}
            onSubmit={(q) => runSearch(q)}
            onFavorite={(f) => openPlace(placeOfFavorite(f))}
            onRecent={(r) => openPlace(r)}
            onDirections={() => startDirections()}
            onClose={closePanel}
            onCategory={(label, q) => runSearch(q, label)}
            accessory={isNarrow ? <span className="search-account"><AccountButton user={user} syncState={syncState} syncOn={syncOn} /></span> : undefined}
          />
          {!panelOpen && (
            <div className="dock">
              <Dock active={view.kind === 'saved' || view.kind === 'recents' ? (view.kind as RailItem) : null} savedCount={snapshot.favorites.length} onSelect={(item) => { setCollapsed(false); setRoutes([]); setView(view.kind === item ? { kind: 'home' } : { kind: item }) }} />
              <CategoryChips active={activeChip} onPick={(label, q) => runSearch(q, label)} />
            </div>
          )}
        </div>
      )}

      {view.kind !== 'home' && (
        <aside className={'side-panel' + (collapsed ? ' collapsed' : '') + (view.kind === 'directions' ? ' with-header' : '')} style={isNarrow ? undefined : { left: EDGE, width: PANEL_WIDTH }} aria-label="Details">
          {view.kind === 'directions' && (
            <div className="dir-header">
              <button className="icon-btn" onClick={goBack} aria-label="Close directions"><Icon name="close" /></button>
              <strong>Directions</strong>
            </div>
          )}
          {view.kind !== 'directions' && 'back' in view && view.back && (
            <button className="back-btn" onClick={goBack}><Icon name="arrow_back" size={18} /> Back to {view.back.kind === 'results' ? view.back.label : 'results'}</button>
          )}
          {view.kind === 'results' && (
            <ResultsPanel
              title={`${view.label} near ${camera ? 'this area' : 'you'}`}
              results={results}
              hovered={hovered}
              onHover={setHovered}
              onPick={(r) => openPlace(toPlace(r), { back: view })}
              onDirections={(r) => startDirections(toPlace(r))}
            />
          )}
          {view.kind === 'place' && (
            <PlacePanel
              place={view.place}
              favorite={favoriteOf(view.place)}
              onDirections={() => startDirections(view.place)}
              onToggleFavorite={() => toggleFavorite(view.place)}
              onEditFavorite={(patch) => editFavorite(view.place, patch)}
              onNearby={(p) => { setFlyTo({ latitude: p.latitude, longitude: p.longitude, zoom: 16 }); runSearch('restaurants', 'Restaurants') }}
              onToast={notify}
            />
          )}
          {view.kind === 'directions' && (
            <DirectionsPanel
              transitAvailable={transitOn}
              speedLimitsAvailable={speedOn}
              trafficAvailable={trafficOn}
              stops={view.stops}
              routes={routes}
              selectedRoute={selectedRoute}
              mode={view.travel}
              busy={routeBusy || (needsFix && !geo.fix && geo.busy)}
              error={directionsError}
              near={camera?.center ?? geo.fix}
              when={when}
              modeTimes={modeTimes}
              onStops={(stops) => { setRoutes([]); setView({ ...view, stops }) }}
              onMode={(t) => { setRoutes([]); setView({ ...view, travel: t }) }}
              onWhen={setWhen}
              onSelectRoute={setSelectedRoute}
              onToast={notify}
              cameras={routeCameras.onRoute}
              camerasPending={routeCameras.active ? routeCameras.pending : undefined}
              camerasUnchecked={routeCameras.unchecked}
              camerasCheckedMeters={routeCameras.checkedMeters}
              webcams={routeCameras.webcams}
              onOpenWebcam={openWebcam}
            />
          )}
          {view.kind === 'saved' && (
            <SavedPanel
              favorites={snapshot.favorites}
              signedIn={!!user}
              onPick={(f) => openPlace(placeOfFavorite(f), { back: { kind: 'saved' } as View })}
              onRemove={(f) => commit((s) => ({ favorites: s.favorites.filter((x) => x.id !== f.id) }))}
            />
          )}
          {view.kind === 'recents' && (
            <RecentsPanel recents={snapshot.recents} onPick={(r) => openPlace(r)} onClear={() => commit(() => ({ recents: [] }))} />
          )}
        </aside>
      )}
      {view.kind !== 'home' && !isNarrow && (
        <button className="collapse-tab" style={{ left: collapsed ? 0 : EDGE + PANEL_WIDTH }} onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? 'Expand side panel' : 'Collapse side panel'} title={collapsed ? 'Expand side panel' : 'Collapse side panel'}>
          <Icon name={collapsed ? 'arrow_right' : 'arrow_left'} />
        </button>
      )}

      <div className="top-right">
        <a className="get-app-pill" href={config.testFlightURL} target="_blank" rel="noreferrer"><Icon name="smartphone" size={18} /> Get the iPhone app</a>
        <AccountButton user={user} syncState={syncState} syncOn={syncOn} />
      </div>

      {/* One column of glass at the right edge, as in Apple Maps; the compass and floors join it from IndoorLayer. */}
      <div className="map-rail">
        <div className="rail-controls">
          <button className="ctrl glass" onClick={geo.locate} disabled={geo.busy} aria-label="Show your location" title="Show your location"><Icon name={geo.fix ? 'my_location' : 'location_searching'} size={20} /></button>
          <div className="ctrl-group glass">
            <button className="ctrl" onClick={() => mapInstance?.zoomIn()} aria-label="Zoom in" title="Zoom in"><Icon name="add" size={22} /></button>
            <button className="ctrl" onClick={() => mapInstance?.zoomOut()} aria-label="Zoom out" title="Zoom out"><Icon name="remove" size={22} /></button>
          </div>
          <button className={'ctrl ctrl-3d glass' + (is3D ? ' on' : '')} aria-pressed={is3D} onClick={() => {
            const next = !is3D
            setIs3D(next)
            setPrefers3D(next)
            mapInstance?.easeTo({ pitch: next ? 55 : 0, duration: 600 })
          }} aria-label={is3D ? 'Show the map flat (2D)' : 'Show buildings in 3D'} title={is3D ? '2D map' : '3D map'}>{is3D ? '2D' : '3D'}</button>
        </div>
        <div className="rail-indoor" ref={setRail} />
      </div>

      {base !== 'satellite' && !isNarrow && camera && camera.zoom >= 14 && !!mapInstance?.getLayer('kova-unpaved-roads') && <div className="surface-key" title="Only roads explicitly tagged unpaved by the map provider are marked. Other surfaces may be unknown."><i />Mapped unpaved roads</div>}
      <div className="layers-wrap" style={{ left: (isNarrow ? 8 : leftInset + 16) }}>
        <LayersControl version={VERSION_LABEL} transitAvailable={transitOn} transit={transitMap} onTransit={(v) => { setTransitMap(v); keepLayer('transit', v) }} camerasAvailable={camerasOn} cameras={cameraMap} onCameras={(v) => { setCameraMap(v); keepLayer('cameras', v) }} liveAvailable={liveOn} live={liveMap} onLive={toggleLive} speedLimitsAvailable={speedOn} trafficAvailable={trafficOn} speedLimits={speedLimits} onSpeedLimits={setSpeedLimits} base={base} traffic={traffic} reports={showReports && reportsOn} reportsAvailable={reportsOn} signedIn={!!user} onBase={setBase} onTraffic={setTraffic} onReports={setShowReports} />
      </div>

      <div className="banners" style={{ left: isNarrow ? 8 : leftInset + 16 }}>
        {remote.announcement && <AnnouncementBanner a={remote.announcement} onDismiss={remote.dismissAnnouncement} />}
        {remote.updateNudge && <UpdateNudge message={remote.config.latestVersion.message} onDismiss={remote.dismissUpdate} />}
      </div>

      {toast && <div className="toast" role="status">{toast}</div>}
      {webcam ? <LiveCameraPicture camera={webcam} view={liveView} strip={liveShows} left={isNarrow || tight ? edge : besideLayers} tight={isNarrow || tight} onOpen={openWebcam} onClose={closeWebcam} />
        : liveShows && (mapInstance || drive) && <LiveCameraStrip view={liveView} along={drive !== null} folded={liveFolded} left={!pill && (isNarrow || tight) ? edge : besideLayers} tight={tight} from={closedCamera.current} onFold={setLiveFolded} onOpen={openWebcam} onPoint={setPointed} onClose={() => { toggleLive(false); document.querySelector<HTMLElement>('.layers-tile')?.focus() /* where it is turned on again */ }} />}

      {/* Tower gates. Update-required wins over maintenance; messages never sit on top of either. */}
      {remote.updateRequired ? (
        <UpdateRequired message={remote.config.minimumVersion.message} />
      ) : remote.maintenance ? (
        <Maintenance message={remote.config.maintenance.message} checking={remote.checking} onRetry={() => void remote.refresh(true)} />
      ) : remote.message ? (
        <MessageCard m={remote.message} onDone={() => remote.readMessage(remote.message!)} />
      ) : null}
    </div>
  )
}
