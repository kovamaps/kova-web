import { useId } from 'react'

const KITE = 'M5 0 L10 6.2 L5 12 L0 6.2 Z'

/** A rating out of five, drawn as Kova kites. The number is always written beside it. */
export function Stars({ rating, size = 12 }: { rating: number; size?: number }) {
  const clip = useId()
  const filled = Math.max(0, Math.min(5, rating))
  const whole = Math.floor(filled)
  // Each kite is 10 wide with a gap of 2; the clip stops part-way through the last one.
  const width = whole * 12 + (filled - whole) * 10
  return (
    <svg className="rating-kites" viewBox="0 0 58 12" height={size} width={(size * 58) / 12} role="img" aria-label={`${rating.toFixed(1)} out of 5`}>
      <clipPath id={clip}><rect width={width} height="12" /></clipPath>
      {[0, 1, 2, 3, 4].map((i) => <path key={i} d={KITE} transform={`translate(${i * 12} 0)`} className="kite-off" />)}
      <g clipPath={`url(#${clip})`}>{[0, 1, 2, 3, 4].map((i) => <path key={i} d={KITE} transform={`translate(${i * 12} 0)`} className="kite-on" />)}</g>
    </svg>
  )
}

export const PRICE: Record<string, string> = {
  PRICE_LEVEL_INEXPENSIVE: '$',
  PRICE_LEVEL_MODERATE: '$$',
  PRICE_LEVEL_EXPENSIVE: '$$$',
  PRICE_LEVEL_VERY_EXPENSIVE: '$$$$',
}
