/** The Kova mark: a pin standing in a ring, on the brand gradient. */
export function LogoMark({ size = 32 }: { size?: number }) {
  return <img src="/favicon.svg" width={size} height={size} alt="" className="logo-mark" />
}

/** The Kova kite (Brand.Kite on iPhone): the search mark, the place pin and the rating mark. */
export function Kite({ size = 16 }: { size?: number }) {
  return <svg className="kite" viewBox="0 0 20 24" height={size} width={(size * 20) / 24} aria-hidden="true"><path d="M10 0 L20 14 L10 24 L0 14 Z" /></svg>
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <LogoMark size={28} />
      <span>Kova</span>
    </span>
  )
}
