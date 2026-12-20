// The "human" mark (SPEC §13): a rounded checkbox whose tick is one slightly uneven hand stroke.
// Used in the challenge header, on picked tiles, the pairing screen, the log and the logo.

/** The tick stroke alone. `drawn` animates it in (CSS, off under reduced motion). */
export function Tick(props: { drawn?: boolean; className?: string }) {
  return (
    <svg
      className={`tick ${props.className ?? ""}`}
      data-drawn={props.drawn ?? true}
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path pathLength={1} d="M4.6 12.9c1.5 1.1 2.9 2.6 4.1 4.6.2.3.5.3.7 0 2.4-4.6 5.5-8.6 9.9-12" />
    </svg>
  );
}

/** The checkbox with the tick in it. Decorative: the label next to it carries the meaning. */
export function Checkbox(props: { checked: boolean; size?: number; className?: string }) {
  const size = props.size ?? 28;
  return (
    <span
      className={`checkbox ${props.className ?? ""}`}
      data-checked={props.checked}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <Tick drawn={props.checked} />
    </span>
  );
}

/** The logo: the checkbox, ticked, and the name. */
export function Logo() {
  return (
    <span className="logo">
      <Checkbox checked size={22} className="logo-box" />
      <span className="logo-name">I'm Not a Robot</span>
    </span>
  );
}
