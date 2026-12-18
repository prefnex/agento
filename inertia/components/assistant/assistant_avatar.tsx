import { useId } from 'react'
import {
  avatarArtworkColors,
  avatarPaletteForColor,
  parseAvatarPreset,
  type AvatarPreset,
} from '#theme/avatar_parts'
export type AssistantStatusState = 'idle' | 'working' | 'paused'

/** `ui/avatar` sizes (components.md §1.1): sm 28px, md 36px, lg 56px. */
const sizePx = { sm: 28, md: 36, lg: 56 } as const

export type AssistantAvatarSize = keyof typeof sizePx

const bodies: Record<AvatarPreset['shape'], string> = {
  round: 'M50 12a40 40 0 1 1 0 80a40 40 0 1 1 0-80z',
  drop: 'M50 8C66 26 90 44 90 62a40 40 0 0 1-80 0C10 44 34 26 50 8z',
  blob: 'M54 10c22 2 37 18 36 40s-14 42-40 42S10 78 11 52 30 8 54 10z',
  squircle: 'M50 12c32 0 40 8 40 40s-8 40-40 40-40-8-40-40 8-40 40-40z',
}

/**
 * Parts-based assistant avatar (ACC-28, Avatar mockup). Composes shape,
 * eyes, mouth, accessory, and color into an inline SVG; `accent` renders
 * from the theme brand token. Status motion (idle breath/blink, working
 * float + spinning ring, paused still with sleepy eyes and the pause
 * glyph) lives in `app.css` and stops under reduced motion (UI-42).
 */
export default function AssistantAvatar({
  preset,
  size = 'md',
  status = 'idle',
  label,
  className,
}: {
  preset: string | AvatarPreset
  size?: AssistantAvatarSize | number
  status?: AssistantStatusState
  label?: string
  className?: string
}) {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '')
  const gid = `agav-${reactId}`
  const parts = parseAvatarPreset(preset)
  const eyes = status === 'paused' ? 'sleepy' : parts.eyes
  const px = typeof size === 'number' ? size : sizePx[size]

  const palette = avatarPaletteForColor(parts.color)
  const ink = avatarArtworkColors.ink
  const display = (on: boolean) => (on ? 'inline' : 'none')

  return (
    <svg
      viewBox="-6 -6 112 112"
      width={px}
      height={px}
      role="img"
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
      data-slot="assistant-avatar"
      data-status={status}
      className={`assistant-avatar${status === 'working' ? ' working' : ''}${status === 'paused' ? ' paused' : ''}${className ? ` ${className}` : ''}`}
      style={{ flex: 'none' }}
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" style={{ stopColor: palette.light }} />
          <stop offset="1" style={{ stopColor: palette.mid }} />
        </linearGradient>
      </defs>
      {status === 'working' ? (
        <circle
          className="agav-ring"
          cx="50"
          cy="52"
          r="52"
          fill="none"
          style={{ stroke: palette.strong }}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="40 290"
        />
      ) : null}
      <g className="agav-float">
        <path d={bodies[parts.shape]} fill={`url(#${gid})`} />
        <path
          d={bodies[parts.shape]}
          fill="none"
          stroke="rgba(255,255,255,.55)"
          strokeWidth="1.2"
        />
        <ellipse
          cx="36"
          cy="30"
          rx="12"
          ry="7"
          fill="rgba(255,255,255,.35)"
          transform="rotate(-24 36 30)"
        />
        <circle cx="30" cy="62" r="5" fill={avatarArtworkColors.blush} opacity="0.3" />
        <circle cx="70" cy="62" r="5" fill={avatarArtworkColors.blush} opacity="0.3" />
        <g
          className="agav-eyes"
          fill={ink}
          stroke={ink}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <g style={{ display: display(eyes === 'dots') }}>
            <ellipse cx="39" cy="50" rx="3.6" ry="4.6" stroke="none" />
            <ellipse cx="61" cy="50" rx="3.6" ry="4.6" stroke="none" />
          </g>
          <g style={{ display: display(eyes === 'happy') }}>
            <path d="M33 52q6-7 12 0M55 52q6-7 12 0" fill="none" />
          </g>
          <g style={{ display: display(eyes === 'curious') }}>
            <circle cx="39" cy="50" r="5.5" stroke="none" />
            <circle cx="61" cy="51" r="3.6" stroke="none" />
            <circle cx="40.5" cy="48.5" r="1.6" fill={avatarArtworkColors.white} stroke="none" />
            <path d="M56 42l9-2" fill="none" />
          </g>
          <g style={{ display: display(eyes === 'sleepy') }}>
            <path d="M33 51q6 5 12 0M55 51q6 5 12 0" fill="none" />
          </g>
        </g>
        <g fill={ink} stroke={ink} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <g style={{ display: display(parts.mouth === 'smile') }}>
            <path d="M43 63q7 6 14 0" fill="none" />
          </g>
          <g style={{ display: display(parts.mouth === 'open') }}>
            <ellipse cx="50" cy="65" rx="4.5" ry="4" stroke="none" />
          </g>
          <g style={{ display: display(parts.mouth === 'flat') }}>
            <path d="M45 64h10" fill="none" />
          </g>
          <g style={{ display: display(parts.mouth === 'grin') }}>
            <path d="M40 61q10 13 20 0z" strokeWidth="2" />
          </g>
        </g>
        {parts.accessory === 'glasses' ? (
          <g fill="rgba(255,255,255,.18)" stroke={ink} strokeWidth="2.4">
            <circle cx="39" cy="50" r="9.5" />
            <circle cx="61" cy="50" r="9.5" />
            <path d="M48.5 50h3M29.5 48l-8-3M70.5 48l-8-3" fill="none" />
          </g>
        ) : null}
        {parts.accessory === 'headset' ? (
          <g fill="none" stroke={ink} strokeWidth="3.4" strokeLinecap="round">
            <path d="M16 50a34 34 0 0 1 68 0" />
            <rect x="9" y="46" width="10" height="16" rx="5" fill={ink} />
            <rect x="81" y="46" width="10" height="16" rx="5" fill={ink} />
            <path d="M14 62q2 12 22 12" strokeWidth="2.4" />
          </g>
        ) : null}
        {parts.accessory === 'sprout' ? (
          <g stroke={avatarArtworkColors.sproutDark} strokeWidth="2.6" strokeLinecap="round">
            <path d="M50 16v-10" fill="none" />
            <path d="M50 9c-2-8-12-9-14-6 3 6 10 7 14 6z" fill={avatarArtworkColors.sproutLight} />
            <path d="M50 7c3-7 12-7 13-4-3 5-9 5-13 4z" fill={avatarArtworkColors.sproutMid} />
          </g>
        ) : null}
        {parts.accessory === 'bow' ? (
          <g fill={avatarArtworkColors.bow} stroke={ink} strokeWidth="1.6" strokeLinejoin="round">
            <path d="M64 18l12-8v14zM64 18l-11-9v15z" />
            <circle cx="64" cy="18" r="3.4" />
          </g>
        ) : null}
      </g>
      {status === 'paused' ? (
        <g>
          <circle cx="86" cy="86" r="11" fill="var(--card)" />
          <rect x="81" y="80" width="3.4" height="12" rx="1.5" fill={ink} />
          <rect x="87.6" y="80" width="3.4" height="12" rx="1.5" fill={ink} />
        </g>
      ) : null}
    </svg>
  )
}
