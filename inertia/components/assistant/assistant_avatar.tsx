import { useId } from 'react'
import {
  characterInk,
  avatarPalettes,
  parseAvatarPreset,
  type AvatarPreset,
} from '#theme/avatar_parts'
import face from '~/assets/assistant/face.webp'
import { useRecoloredImage } from '~/hooks/use_recolored_image'
import { bodyFilter, characterLook, EYE_DEPTH, HEAD_DOME, WEAR_BOX } from '~/lib/character_look'
import { cn } from '~/lib/utils'

export type AssistantStatusState = 'idle' | 'working' | 'paused'

/** `ui/avatar` sizes (components.md §1.1): sm 28px, md 36px, lg 56px. */
const sizePx = { sm: 28, md: 36, lg: 56 } as const

export type AssistantAvatarSize = keyof typeof sizePx

/** What is on his mind while he works: brows from the middle of each eye, and a mouth. */
const MOODS = {
  calm: { mouth: 'M44 65.5q6 5 12 0' },
  think: { brows: ['M-4.5 -11q4 -2.5 8 -1', 'M-3.5 -15q4 -2.5 8 0'], mouth: 'M46 67.5q4 -1.5 8 0' },
  read: { mouth: 'M46 67q4 2 8 0' },
  act: { brows: ['M-4.5 -11l8.5 .7', 'M4.5 -11l-8.5 .7'], mouth: 'M44.5 66q7 4.5 12 -2' },
  ask: {
    brows: ['M-4.5 -12q4 -3.5 8 -1', 'M-3.5 -13q4 -2.5 8 1'],
    mouth: 'M48.5 67.5a1.5 1.9 0 1 0 3 0a1.5 1.9 0 1 0 -3 0z',
  },
  stuck: { brows: ['M-4.5 -10l8 -3', 'M4.5 -10l-8 -3'], mouth: 'M45 68.5q5 -4 10 0' },
  glad: { mouth: 'M43 64q7 9 14 0z' },
} satisfies Record<string, { brows?: [string, string]; mouth: string }>

export type AssistantMood = keyof typeof MOODS

/** Where the face picture sits in the 720 render the look is measured on. */
const FACE = { x: 72, y: 64.8, size: 576 }
const percent = (value: number) => `${(value / FACE.size) * 100}%`
const wearStyle = {
  left: percent(WEAR_BOX.x - FACE.x),
  top: percent(WEAR_BOX.y - FACE.y),
  width: percent(WEAR_BOX.size),
  height: percent(WEAR_BOX.size),
}
/** Cuts his antennae off where cloth covers them. */
const domeClip = (() => {
  const [left, right, y] = [
    HEAD_DOME.cx - HEAD_DOME.rx - FACE.x,
    HEAD_DOME.cx + HEAD_DOME.rx - FACE.x,
    HEAD_DOME.cy - FACE.y,
  ].map((value) => value / FACE.size)
  const [rx, ry] = [HEAD_DOME.rx / FACE.size, HEAD_DOME.ry / FACE.size]
  return `M0 1V${y}H${left}A${rx} ${ry} 0 0 1 ${right} ${y}H1V1Z`
})()

/** His eyes, each this far from the middle. Behind glasses they sit as in the live face, in the lenses. */
const EYES = { out: 12.5, y: 54 }
const EYES_IN_LENSES = { out: 18, y: 50.5 }

/** As in the live face: glasses go almost as far as the eyes, a hat turns a little. */
const EYEWEAR_FOLLOWS = 0.85
const HAT_FOLLOWS = 0.25
const GAZE_MOVE = 'ease-spring transition-transform duration-500 motion-reduce:transition-none'

/**
 * The assistant's avatar (ACC-28): the slime character's face, cut from
 * the same render as the chats page character, in the user's color and
 * wearing what they chose. Eyes
 * and mouth are vectors so they stay crisp at 28px. Status motion (idle
 * breath/blink, working float + spinning ring, paused still with closed
 * eyes and the pause glyph) lives in `app.css` and stops under reduced
 * motion (UI-42). The color filter sits on the `img`: Safari ignores CSS
 * filters on elements inside an SVG.
 */
export default function AssistantAvatar({
  preset,
  size = 'md',
  status = 'idle',
  talking = false,
  hasHat = true,
  eyes = 'open',
  mood,
  gaze,
  label,
  className,
}: {
  preset: string | AvatarPreset
  size?: AssistantAvatarSize | number
  status?: AssistantStatusState
  /** His mouth opens as far as `--voice-level` (0 to 1) of an element around him. */
  talking?: boolean
  hasHat?: boolean
  /** Shut when he sleeps, two arcs when he is glad. */
  eyes?: 'open' | 'closed' | 'happy'
  /** Without one he only smiles. */
  mood?: AssistantMood
  /** How far his eyes turn, on the 100 wide face. */
  gaze?: { x: number; y: number }
  label?: string
  className?: string
}) {
  const chosen = parseAvatarPreset(preset)
  const palette = avatarPalettes[chosen.color]
  const { headwear: chosenHat, eyewear, cloth } = characterLook(chosen)
  const headwear = hasHat ? chosenHat : null
  const hat = useRecoloredImage(headwear?.src ?? null, headwear?.cloth && cloth ? { cloth } : null)
  const hatTurn =
    headwear && !headwear.cups ? (headwear.half / EYE_DEPTH) * HAT_FOLLOWS * (gaze?.x ?? 0) : 0
  const wear = [
    {
      src: eyewear?.src,
      x: (gaze?.x ?? 0) * EYEWEAR_FOLLOWS,
      y: (gaze?.y ?? 0) * EYEWEAR_FOLLOWS,
    },
    { src: hat, x: hatTurn, y: 0 },
  ]
  const eyesAt = eyewear ? EYES_IN_LENSES : EYES
  const feeling: { brows?: [string, string]; mouth: string } | undefined = mood && MOODS[mood]
  const look = mood === 'glad' ? 'happy' : eyes
  const clipId = useId()
  const px = typeof size === 'number' ? size : sizePx[size]

  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
      data-slot="assistant-avatar"
      data-status={status}
      className={cn(
        'assistant-avatar relative block flex-none',
        status === 'working' && 'working',
        status === 'paused' && 'paused',
        className
      )}
      style={{ width: px, height: px }}
    >
      <span className="agav-float absolute inset-[5%] block">
        <span
          className="absolute inset-0 block origin-bottom"
          style={{ transform: headwear ? `scale(${headwear.faceZoom})` : undefined }}
        >
          <img
            src={face}
            alt=""
            draggable={false}
            className="size-full"
            style={{
              filter: bodyFilter(chosen.color),
              clipPath: headwear?.wrap && `url(#${clipId})`,
            }}
          />
          <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" aria-hidden="true">
            {headwear?.wrap && (
              <clipPath id={clipId} clipPathUnits="objectBoundingBox">
                <path d={domeClip} />
              </clipPath>
            )}
            {status === 'paused' || look !== 'open' ? (
              <g fill="none" stroke={characterInk.flat} strokeWidth="3.4" strokeLinecap="round">
                {[-1, 1].map((side) => (
                  <path
                    key={side}
                    d={
                      status !== 'paused' && look === 'happy'
                        ? 'M-5.5 2q5.5 -6 11 0'
                        : 'M-5.5 0q5.5 5 11 0'
                    }
                    transform={`translate(${50 + side * eyesAt.out} ${eyesAt.y})`}
                  />
                ))}
              </g>
            ) : (
              <g
                className={GAZE_MOVE}
                style={gaze && { transform: `translate(${gaze.x}px, ${gaze.y}px)` }}
              >
                <g className="agav-eyes" fill={characterInk.flat}>
                  <ellipse cx={50 - eyesAt.out} cy={eyesAt.y} rx="4.2" ry="6.6" />
                  <ellipse cx={50 + eyesAt.out} cy={eyesAt.y} rx="4.2" ry="6.6" />
                </g>
                {/* Glasses cover the place of brows. */}
                {!eyewear &&
                  feeling?.brows?.map((brow, index) => (
                    <path
                      key={brow}
                      d={brow}
                      transform={`translate(${50 + (index ? 1 : -1) * eyesAt.out} ${eyesAt.y})`}
                      fill="none"
                      stroke={characterInk.flat}
                      strokeOpacity=".8"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                  ))}
              </g>
            )}
            {talking ? (
              <ellipse
                className="agav-mouth"
                cx="50"
                cy="67.5"
                rx="5"
                ry="5.5"
                fill={characterInk.flat}
              />
            ) : (
              <path
                d={feeling?.mouth ?? 'M45 65.5q5 4.6 10 0'}
                fill={mood === 'glad' || mood === 'ask' ? characterInk.flat : 'none'}
                stroke={characterInk.flat}
                strokeWidth="2.8"
                strokeLinecap="round"
              />
            )}
          </svg>
          {wear.map(
            ({ src, x, y }) =>
              src && (
                <span
                  key={src}
                  className={cn('absolute inset-0 block', GAZE_MOVE)}
                  style={{ transform: `translate(${x}%, ${y}%)` }}
                >
                  <img
                    src={src}
                    alt=""
                    draggable={false}
                    className="absolute max-w-none"
                    style={wearStyle}
                  />
                </span>
              )
          )}
        </span>
      </span>
      {status === 'idle' ? null : (
        <svg viewBox="0 0 112 112" className="absolute inset-0 size-full" aria-hidden="true">
          {status === 'working' ? (
            <circle
              className="agav-ring"
              cx="56"
              cy="56"
              r="54"
              fill="none"
              stroke={palette.strong}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray="40 299.3"
            />
          ) : (
            <g>
              <circle cx="93" cy="93" r="14" fill="var(--card)" />
              <path
                d="M89 87v12M97 87v12"
                stroke="var(--foreground)"
                strokeWidth="3.8"
                strokeLinecap="round"
              />
            </g>
          )}
        </svg>
      )}
    </span>
  )
}
