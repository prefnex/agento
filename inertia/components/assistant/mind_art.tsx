import { FILE_SHAPES } from '~/components/assistant/assistant_files'

/** What he is made of: a drop that beats like a heart, half full and swaying. */
export function SoulArt() {
  return (
    <svg viewBox="0 0 96 80" aria-hidden="true" className="mind-art h-20 w-24 overflow-visible">
      <circle className="mind-ring" cx="48" cy="42" r="30" />
      <circle className="mind-ring" cx="48" cy="42" r="30" />
      <g className="mind-heart">
        <svg x="18" y="10" width="60" height="60" viewBox="0 0 24 24">
          <clipPath id="mind-drop">
            <path d={FILE_SHAPES.soul} />
          </clipPath>
          <path d={FILE_SHAPES.soul} className="mind-fill-soft" />
          <g clipPath="url(#mind-drop)">
            <path
              className="mind-wave mind-fill-mid"
              d="M-12 11.6q3 -1.8 6 0t6 0t6 0t6 0t6 0t6 0t6 0V24H-12Z"
            />
            <path
              className="mind-wave mind-wave-front mind-fill"
              d="M-12 13q3 -1.8 6 0t6 0t6 0t6 0t6 0t6 0t6 0V24H-12Z"
            />
          </g>
          <path
            d="M8.2 13.2q.3 -2.1 1.7 -4"
            className="mind-shine"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
        </svg>
      </g>
    </svg>
  )
}

/** How he talks: three dots while he thinks of it, then a smile. */
export function StyleArt() {
  return (
    <svg viewBox="0 0 96 80" aria-hidden="true" className="mind-art h-20 w-24 overflow-visible">
      <path
        className="mind-echo mind-fill-soft"
        d="M66 12h10a9 9 0 0 1 0 18h-1l-5 5v-5h-4a9 9 0 0 1 0 -18Z"
      />
      <g className="mind-nod">
        <path
          className="mind-fill"
          d="M44 20c17 0 28 9 28 22s-11 22 -28 22c-3.500 0 -6.800 -.4 -9.800 -1.200L20 70l3.400 -12.400C18.600 53.600 16 48.200 16 42c0 -13 11 -22 28 -22Z"
        />
        <g className="mind-dots mind-ink">
          <circle cx="32" cy="42" r="3.6" />
          <circle cx="44" cy="42" r="3.6" />
          <circle cx="56" cy="42" r="3.6" />
        </g>
        <g className="mind-smile mind-ink">
          <circle cx="35" cy="37" r="3" />
          <circle cx="53" cy="37" r="3" />
          <path d="M34 46.500q10 9 20 0" strokeWidth="3.6" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  )
}

/** Where each kind sits in the net, over its own number. */
const NODES = [
  { x: 40, y: 44 },
  { x: 120, y: 22 },
  { x: 200, y: 50 },
  { x: 280, y: 26 },
] as const
const LINKS = [
  'M40 44Q80 14 120 22',
  'M120 22Q160 30 200 50',
  'M200 50Q240 54 280 26',
  'M40 44Q120 86 200 50',
] as const

/** A kind he remembers more of is a bigger light; one with nothing is an empty ring. */
const nodeSize = (count: number) => 7 + Math.min(9, Math.sqrt(count) * 2.2)

/** What he remembers: lights that lead to one another, a thought running between them. */
export function MemoryArt({ counts }: { counts: readonly number[] }) {
  return (
    <svg
      viewBox="0 0 320 76"
      aria-hidden="true"
      className="mind-art w-full overflow-visible rtl:-scale-x-100"
    >
      {LINKS.map((link) => (
        <path key={link} d={link} className="mind-link" />
      ))}
      {LINKS.map((link) => (
        <path key={link} d={link} pathLength="100" className="mind-thought" />
      ))}
      {NODES.map(({ x, y }, index) => {
        const count = counts[index] ?? 0
        return count > 0 ? (
          <g key={x} className="mind-node">
            <circle cx={x} cy={y} r={nodeSize(count) + 7} className="mind-fill-soft mind-glow" />
            <circle cx={x} cy={y} r={nodeSize(count)} className="mind-fill" />
          </g>
        ) : (
          <circle key={x} cx={x} cy={y} r="7" className="mind-empty" />
        )
      })}
    </svg>
  )
}
