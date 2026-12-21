import { useId } from 'react'

/**
 * The assistant as one glass sphere (K092), drawn in SVG from `--brand`, so it
 * follows the accent and the light and dark modes. Decorative: the text beside
 * it carries the meaning. Its slow motion stops with reduced motion.
 */
export default function AssistantSphere() {
  // `useId` may hold characters that are not valid inside `url(#...)`.
  const id = `sphere-${useId().replace(/[^\w-]/g, '')}`

  return (
    <svg className="landing-sphere" viewBox="0 0 400 400" aria-hidden="true">
      <defs>
        <radialGradient id={`${id}-body`} cx=".36" cy=".26" r=".86">
          <stop offset="0" className="sphere-core" />
          <stop offset=".38" className="sphere-mid" />
          <stop offset=".78" className="sphere-body" />
          <stop offset="1" className="sphere-rim" />
        </radialGradient>
        <radialGradient id={`${id}-edge`} cx=".5" cy=".5" r=".5">
          <stop offset=".74" stopColor="white" stopOpacity="0" />
          <stop offset=".93" stopColor="white" stopOpacity=".16" />
          <stop offset="1" stopColor="white" stopOpacity=".62" />
        </radialGradient>
        <linearGradient id={`${id}-line`} x1=".2" y1="0" x2=".7" y2="1">
          <stop offset="0" stopColor="white" stopOpacity=".95" />
          <stop offset=".4" stopColor="white" stopOpacity=".1" />
          <stop offset=".75" stopColor="white" stopOpacity=".1" />
          <stop offset="1" stopColor="white" stopOpacity=".7" />
        </linearGradient>
        <linearGradient id={`${id}-gloss`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="white" stopOpacity=".85" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <filter id={`${id}-soft`} x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="30" />
        </filter>
        <filter id={`${id}-smooth`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <clipPath id={`${id}-clip`}>
          <circle cx="200" cy="200" r="192" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id}-clip)`}>
        <rect width="400" height="400" fill={`url(#${id}-body)`} />
        <g className="sphere-flow" filter={`url(#${id}-soft)`}>
          <ellipse className="sphere-sky" cx="112" cy="296" rx="112" ry="62" opacity=".85" />
          <ellipse className="sphere-violet" cx="312" cy="196" rx="72" ry="112" opacity=".6" />
          <ellipse className="sphere-glow" cx="136" cy="112" rx="92" ry="62" fill="white" />
          <ellipse cx="250" cy="352" rx="120" ry="42" fill="white" opacity=".45" />
        </g>
        <g className="sphere-wave" filter={`url(#${id}-smooth)`} fill="white">
          <path
            d="M-10 232C70 160 130 172 196 216s136 62 224-14v52c-84 66-150 54-218 12S72 214-10 288z"
            opacity=".42"
          />
          <path
            d="M-10 268c84-54 146-34 208 4s132 44 222-18v28c-88 52-156 40-222 6S70 262-10 306z"
            opacity=".3"
          />
        </g>
        <circle cx="200" cy="200" r="192" fill={`url(#${id}-edge)`} />
        <ellipse
          className="sphere-gloss"
          cx="168"
          cy="66"
          rx="104"
          ry="42"
          fill={`url(#${id}-gloss)`}
          transform="rotate(-14 168 66)"
          filter={`url(#${id}-smooth)`}
        />
      </g>
      <circle cx="200" cy="200" r="191" fill="none" stroke={`url(#${id}-line)`} strokeWidth="2.5" />
    </svg>
  )
}
