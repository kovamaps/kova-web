import { photoURL, type NearbyPlace } from '../lib/google'
import { Icon } from './Icon'
import { VisiblePhoto } from './VisiblePhoto'

interface Props {
  title: string
  results: NearbyPlace[] | 'loading' | 'error'
  hovered: string | null
  onHover: (id: string | null) => void
  onPick: (p: NearbyPlace) => void
  onDirections: (p: NearbyPlace) => void
}

/** Results, numbered like their pins on the map: name, category, address, photo. Ratings and
 *  hours are Enterprise fields, so they show on the place card, not here. */
export function ResultsPanel({ title, results, hovered, onHover, onPick, onDirections }: Props) {
  return (
    <div className="panel-body">
      <header className="panel-head">
        <h2>Results</h2>
        <p>{Array.isArray(results) && results.length > 0 && <><span className="mono">{results.length}</span> for </>}{title}</p>
      </header>
      {results === 'loading' && <div className="loading-rows">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" />)}</div>}
      {results === 'error' && <p className="muted pad">Couldn't search right now. Try again in a moment.</p>}
      {Array.isArray(results) && results.length === 0 && <p className="muted pad">No results in this area. Try zooming out.</p>}
      {Array.isArray(results) && (
        <ul className="results">
          {results.map((r, i) => {
            return (
              <li key={r.id} className={hovered === r.id ? 'hover' : ''} onMouseEnter={() => onHover(r.id)} onMouseLeave={() => onHover(null)}>
                <button className="result" onClick={() => onPick(r)}>
                  <span className="result-index mono" aria-hidden="true">{i + 1}</span>
                  <div className="result-text">
                    <strong>{r.displayName?.text}</strong>
                    {r.primaryTypeDisplayName?.text && <span>{r.primaryTypeDisplayName.text}</span>}
                    {r.shortFormattedAddress && <span className="muted">{r.shortFormattedAddress}</span>}
                  </div>
                  {r.photos?.[0] && <VisiblePhoto className="result-thumb" src={photoURL(r.photos[0], 160)} />}
                </button>
                <button className="result-dir" onClick={() => onDirections(r)} aria-label={`Directions to ${r.displayName?.text}`} title="Directions">
                  <Icon name="directions" size={20} />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <p className="panel-foot">Results and photos from Google.</p>
    </div>
  )
}
