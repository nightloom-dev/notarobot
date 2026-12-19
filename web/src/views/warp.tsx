// Distorted text for the captcha (SPEC §13): each glyph gets its own rotation, skew, size and
// offset, seeded by the text so a value always looks the same. Readable on a phone; the plain value
// is in `aria-label` (the captcha checks attention, not sight). Not selectable, so it is read, not
// copied.

/** FNV-1a: a stable seed from the text. */
function seedOf(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Lines of at most `max` characters, broken after a `/`, `.`, `-` or `_` when one is near the end. */
export function lines(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const cut = Math.max(...["/", ".", "-", "_", " "].map((c) => head.lastIndexOf(c)));
    const at = cut >= max / 2 ? cut + 1 : max;
    out.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  return [...out, rest];
}

export function Warped(props: { text: string; label: string; max?: number }) {
  const rows = lines(props.text, props.max ?? 14);
  let seed = seedOf(props.text);
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const size = 40;
  const advance = size * 0.66;
  const lineHeight = size * 1.35;
  const width = Math.max(...rows.map((r) => r.length)) * advance + size * 0.6;
  const height = rows.length * lineHeight + size * 0.4;
  const wave = (y: number) =>
    `M4 ${y} C ${width * 0.3} ${y - size * 0.5}, ${width * 0.6} ${y + size * 0.5}, ${width - 4} ${y - size * 0.1}`;

  return (
    <svg className="warped" role="img" aria-label={props.label} viewBox={`0 0 ${width} ${height}`}>
      {rows.map((row, r) => {
        const base = size * 0.2 + r * lineHeight + lineHeight * 0.78;
        return (
          <g key={r}>
            <path className="warped-line" d={wave(base - size * 0.3)} />
            {[...row].map((glyph, i) => {
              const small = /[,.\-_/:]/.test(glyph);
              const rotate = (rnd() - 0.5) * (small ? 8 : 26);
              const skew = (rnd() - 0.5) * 22;
              const dy = (rnd() - 0.5) * size * 0.22;
              const scale = 0.88 + rnd() * 0.24;
              const x = size * 0.3 + i * advance + advance / 2;
              return (
                <text
                  key={i}
                  transform={`translate(${x.toFixed(1)} ${(base + dy).toFixed(1)}) rotate(${rotate.toFixed(1)}) skewX(${skew.toFixed(1)})`}
                  fontSize={(size * scale).toFixed(1)}
                  fontWeight={small ? 500 : 420 + Math.round(rnd() * 260)}
                  textAnchor="middle"
                >
                  {glyph}
                </text>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}
