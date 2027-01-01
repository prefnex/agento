import { useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react'
import { characterInk, type AvatarPreset } from '#theme/avatar_parts'
import layerBack from '~/assets/assistant/live-back.webp'
import layerHead from '~/assets/assistant/live-head.webp'
import layerHood from '~/assets/assistant/live-hood.webp'
import { useRecoloredImage } from '~/hooks/use_recolored_image'
import { headOfLiveFace, type Head } from '~/lib/character_swap'
import {
  characterLook,
  EAR,
  EYE_DEPTH,
  HEAD_DOME,
  sideInFront,
  tintInk,
  WEAR_BOX,
  type CharacterLook,
} from '~/lib/character_look'

const LEFT_EYE = { x: 141, y: 197.5 }
const RIGHT_EYE = { x: 259, y: 197.5 }
const MOUTH = { x: 200, y: 226 }
/** A path, because some graphics drivers fill an `ellipse` with a gradient at a huge size. */
const EYE_PATH = 'M-10 0A10 16.6 0 0 1 10 0A10 16.6 0 0 1 -10 0Z'

/** This drawing is 400 wide; the look is measured on a 720 render. */
const UNIT = 400 / 720
const wearBox = {
  x: WEAR_BOX.x * UNIT,
  y: WEAR_BOX.y * UNIT,
  width: WEAR_BOX.size * UNIT,
  height: WEAR_BOX.size * UNIT,
}
/** Below the ears everything stays; above them, only what is inside the dome. */
const domePath = (() => {
  const [left, right, y] = [
    (HEAD_DOME.cx - HEAD_DOME.rx) * UNIT,
    (HEAD_DOME.cx + HEAD_DOME.rx) * UNIT,
    HEAD_DOME.cy * UNIT,
  ]
  return `M0 400V${y}H${left}A${HEAD_DOME.rx * UNIT} ${HEAD_DOME.ry * UNIT} 0 0 1 ${right} ${y}H400V400Z`
})()
/** What of his collar is in front of him. Its ends beside his cheeks are not, so he turns over them. */
const COLLAR_FRONT_PATH = 'M0 400V277L52 290V240H347V285L400 264V400Z'

/** The pointer counts as gone after this long still, and he looks around. */
const POINTER_STILL_MS = 4_000
/** How far the pointer has to be, in px, for him to look almost fully aside. */
const LOOK_REACH_PX = 280

/** Places he glances at on his own; the composer is below. */
const GLANCES = [
  [0, 0],
  [0, 0],
  [-0.7, 0.05],
  [0.7, 0.05],
  [0.45, 0.7],
  [-0.3, -0.35],
] as const

const between = (min: number, max: number) => min + Math.random() * (max - min)

/**
 * Turns the accessories with his face, by the same rules as the clips (see
 * `character_stage`): each side of headphones and glasses is drawn twice,
 * behind the head and in front of it, and the front one goes as he looks
 * away from it. `eyeX` and `eyeY` are how far the eyes moved.
 */
function placeWear(root: SVGGElement, look: CharacterLook, eyeX: number, eyeY: number) {
  const turn = eyeX / UNIT / EYE_DEPTH
  function part(name: string) {
    return root.querySelectorAll<SVGElement>(`[data-wear="${name}"]`)
  }
  part('eyewear').forEach((node) =>
    node.setAttribute('transform', `translate(${eyeX * 0.85} ${eyeY * 0.85})`)
  )
  part('hat').forEach((node) =>
    node.setAttribute(
      'transform',
      `translate(${turn * (look.headwear?.half ?? 0) * UNIT * 0.25} 0)`
    )
  )
  for (const side of [-1, 1] as const) {
    const shown = String(sideInFront(side, turn))
    part(`front${side}`).forEach((node) => node.setAttribute('opacity', shown))
    if (!look.eyewear) continue
    const { hinge, strap } = look.eyewear
    const reach = strap ? EAR.x : EAR.x * Math.sqrt(1 - turn * turn)
    part(`arm${side}`).forEach((node) => {
      node.setAttribute('x1', String((HEAD_DOME.cx + side * hinge.x) * UNIT + eyeX * 0.85))
      node.setAttribute('y1', String(hinge.y * UNIT + eyeY * 0.85))
      node.setAttribute('x2', String((HEAD_DOME.cx + side * reach) * UNIT))
      node.setAttribute('y2', String(EAR.y * UNIT))
    })
  }
}

/**
 * The character's live face (ACC-36): the same render as the clips, cut
 * into hood, head, and shadow layers, with vector eyes and mouth on top.
 * Eyes, mouth, and head follow the pointer at different depths, so a
 * small move reads as turning. He breathes, blinks, glances around when
 * the pointer rests, and moves his mouth while `talking`. Every move is
 * written straight to the SVG, never through React state. Still when
 * `animated` is false (UI-42). The parent mirrors it in RTL. Dressed in
 * the user's look (ACC-28): the accessories ride with the head.
 */
export default function LiveFace({
  preset,
  animated,
  talking,
  onHead,
}: {
  preset: AvatarPreset
  animated: boolean
  talking: boolean
  /** Told where the head is on every frame. */
  onHead?: (head: Head) => void
}) {
  const look = useMemo(() => characterLook(preset), [preset])
  const body = look.body && { body: look.body }
  const cloth = look.cloth && { cloth: look.cloth }
  const backUrl = useRecoloredImage(layerBack, cloth)
  const headUrl = useRecoloredImage(layerHead, body)
  const hoodUrl = useRecoloredImage(layerHood, cloth)
  const hatUrl = useRecoloredImage(look.headwear?.src ?? null, look.headwear?.cloth ? cloth : null)
  const ink = {
    rim: tintInk(characterInk.eyeRim, look.body),
    smile: tintInk(characterInk.smile, look.body),
    mouth: tintInk(characterInk.mouth, look.body),
  }
  const zoom = look.headwear?.zoom ?? 1
  const arm = (side: -1 | 1) =>
    look.eyewear && (
      <line
        data-wear={`arm${side}`}
        stroke={look.eyewear.arm}
        strokeWidth={look.eyewear.armWidth * UNIT}
        strokeLinecap="round"
      />
    )

  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const svgRef = useRef<SVGSVGElement | null>(null)
  const headRef = useRef<SVGGElement | null>(null)
  const leftRef = useRef<SVGGElement | null>(null)
  const rightRef = useRef<SVGGElement | null>(null)
  const mouthRef = useRef<SVGGElement | null>(null)
  const smileRef = useRef<SVGPathElement | null>(null)
  const openRef = useRef<SVGEllipseElement | null>(null)
  const wearRef = useRef<SVGGElement | null>(null)
  const talkingRef = useRef(talking)
  const onHeadRef = useRef(onHead)

  useEffect(() => {
    talkingRef.current = talking
    onHeadRef.current = onHead
  }, [talking, onHead])

  // The resting place; the loop below takes over when he moves.
  useLayoutEffect(() => {
    if (wearRef.current) placeWear(wearRef.current, look, 0, 0)
  }, [look, hatUrl])

  useEffect(() => {
    const svg = svgRef.current
    if (!animated || !svg) {
      return
    }
    const mirrored = getComputedStyle(svg).direction === 'rtl' ? -1 : 1
    const pointer = { x: 0, y: 0, at: Number.NEGATIVE_INFINITY }
    const gaze = { x: 0, y: 0 }
    let glance: readonly [number, number] = GLANCES[0]
    let nextGlanceAt = 0
    let blinkAt = performance.now() + between(1_500, 4_000)
    let squashedAt = Number.NEGATIVE_INFINITY
    let mouthOpen = 0
    let previous = performance.now()
    let frame = 0

    const onPointerMove = (event: PointerEvent) => {
      const box = svg.getBoundingClientRect()
      pointer.x = Math.tanh((event.clientX - box.left - box.width / 2) / LOOK_REACH_PX) * mirrored
      pointer.y = Math.tanh((event.clientY - box.top - box.height / 2) / LOOK_REACH_PX)
      pointer.at = performance.now()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && svg.parentElement?.contains(event.target)) {
        squashedAt = performance.now()
      }
    }

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      const elapsed = Math.min(now - previous, 64)
      previous = now

      const following = now - pointer.at < POINTER_STILL_MS
      if (!following && now > nextGlanceAt) {
        glance = GLANCES[Math.floor(Math.random() * GLANCES.length)]
        nextGlanceAt = now + between(1_800, 3_800)
      }
      const targetX = following ? pointer.x : glance[0]
      const targetY = following ? pointer.y : glance[1]
      const ease = 1 - Math.exp(-elapsed / (following ? 110 : 320))
      gaze.x += (targetX - gaze.x) * ease
      gaze.y += (targetY - gaze.y) * ease

      if (now > blinkAt + 170) {
        blinkAt = now + between(2_400, 5_600)
      }
      const blink = now > blinkAt ? Math.sin(((now - blinkAt) / 170) * Math.PI) : 0
      const lid = 1 - 0.92 * Math.max(0, blink)

      const breath = Math.sin(now / 640)
      const since = (now - squashedAt) / 1000
      const squash = since < 1.2 ? Math.exp(-since * 4.5) * Math.cos(since * 17) * 0.07 : 0

      const moved = { x: gaze.x * 6, y: gaze.y * 4 - breath * 1.4 }
      const tilt = gaze.x * 2.4
      const scale = { x: 1 + squash, y: 1 - squash + breath * 0.004 }
      headRef.current?.setAttribute(
        'transform',
        `translate(${moved.x} ${moved.y}) rotate(${tilt} 200 330) ` +
          `translate(200 370) scale(${scale.x} ${scale.y}) translate(-200 -370)`
      )
      onHeadRef.current?.(
        headOfLiveFace(
          { x: moved.x / UNIT, y: moved.y / UNIT },
          (tilt * Math.PI) / 180,
          scale,
          look.headwear?.zoom ?? 1
        )
      )
      const eyeX = gaze.x * 24
      const eyeY = gaze.y * 17
      const drawEye = (node: SVGGElement | null, eye: { x: number; y: number }, far: number) => {
        node?.setAttribute(
          'transform',
          `translate(${eye.x + eyeX} ${eye.y + eyeY}) scale(${1 - 0.2 * Math.max(0, far)} ${lid})`
        )
      }
      drawEye(leftRef.current, LEFT_EYE, -gaze.x)
      drawEye(rightRef.current, RIGHT_EYE, gaze.x)
      if (wearRef.current) placeWear(wearRef.current, look, eyeX, eyeY)

      const voice = talkingRef.current
        ? Math.max(0, 0.55 + 0.45 * Math.sin(now / 71) * Math.cos(now / 173) - 0.12)
        : 0
      mouthOpen += (voice - mouthOpen) * (1 - Math.exp(-elapsed / 45))
      const isOpen = mouthOpen > 0.14
      mouthRef.current?.setAttribute(
        'transform',
        `translate(${MOUTH.x + gaze.x * 19} ${MOUTH.y + gaze.y * 13})`
      )
      smileRef.current?.setAttribute('opacity', isOpen ? '0' : '1')
      openRef.current?.setAttribute('opacity', isOpen ? '1' : '0')
      openRef.current?.setAttribute('ry', String(2 + mouthOpen * 8))
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [animated, look])

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 400 400"
      className="size-full overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`${id}eye`} cx="0.42" cy="0.3" r="0.8">
          <stop offset="0" stopColor={characterInk.eyeLight} />
          <stop offset="0.5" stopColor={characterInk.eyeMid} />
          <stop offset="1" stopColor={characterInk.eyeDark} />
        </radialGradient>
        <clipPath id={`${id}dome`}>
          <path d={domePath} />
        </clipPath>
        <clipPath id={`${id}collar`}>
          <path d={COLLAR_FRONT_PATH} />
        </clipPath>
        <clipPath id={`${id}left`}>
          <rect x="-100" y="-150" width="300" height="600" />
        </clipPath>
        <clipPath id={`${id}right`}>
          <rect x="200" y="-150" width="300" height="600" />
        </clipPath>
      </defs>
      <g transform={`translate(200 400) scale(${zoom}) translate(-200 -400)`}>
        {backUrl && <image href={backUrl} width="400" height="400" />}
        {hoodUrl && !look.headwear?.wrap && <image href={hoodUrl} width="400" height="400" />}
        <g ref={headRef}>
          <g ref={wearRef}>
            {arm(-1)}
            {arm(1)}
            {look.headwear?.cups && hatUrl && <image href={hatUrl} {...wearBox} />}
            {headUrl && (
              <image
                href={headUrl}
                width="400"
                height="400"
                clipPath={look.headwear?.wrap && `url(#${id}dome)`}
              />
            )}
            <g ref={leftRef} transform={`translate(${LEFT_EYE.x} ${LEFT_EYE.y})`}>
              <ellipse rx="11.2" ry="17.8" fill={ink.rim} opacity="0.45" />
              <path d={EYE_PATH} fill={`url(#${id}eye)`} />
              <ellipse
                cx="-2.6"
                cy="-9"
                rx="2.6"
                ry="4"
                fill={characterInk.eyeShine}
                opacity="0.6"
              />
            </g>
            <g ref={rightRef} transform={`translate(${RIGHT_EYE.x} ${RIGHT_EYE.y})`}>
              <ellipse rx="11.2" ry="17.8" fill={ink.rim} opacity="0.45" />
              <path d={EYE_PATH} fill={`url(#${id}eye)`} />
              <ellipse
                cx="-6"
                cy="-7"
                rx="1.5"
                ry="5"
                fill={characterInk.eyeGlint}
                opacity="0.75"
                transform="rotate(8 -6 -7)"
              />
              <ellipse
                cx="5"
                cy="10"
                rx="1.4"
                ry="3"
                fill={characterInk.eyeGlint}
                opacity="0.7"
                transform="rotate(24 5 10)"
              />
            </g>
            <g ref={mouthRef} transform={`translate(${MOUTH.x} ${MOUTH.y})`}>
              <path
                ref={smileRef}
                d="M-11 -2.5Q0 7 11 -2.5"
                fill="none"
                stroke={ink.smile}
                strokeWidth="4.2"
                strokeLinecap="round"
              />
              <ellipse ref={openRef} rx="7.5" ry="4" fill={ink.mouth} opacity="0" />
            </g>
            {([-1, 1] as const).map((side) => (
              <g key={side} data-wear={`front${side}`}>
                {arm(side)}
              </g>
            ))}
            {look.eyewear && <image data-wear="eyewear" href={look.eyewear.src} {...wearBox} />}
            {hatUrl &&
              (look.headwear?.cups ? (
                ([-1, 1] as const).map((side) => (
                  <image
                    key={side}
                    data-wear={`front${side}`}
                    href={hatUrl}
                    clipPath={`url(#${id}${side < 0 ? 'left' : 'right'})`}
                    {...wearBox}
                  />
                ))
              ) : (
                <image data-wear="hat" href={hatUrl} {...wearBox} />
              ))}
          </g>
        </g>
        {hoodUrl && (
          <image
            href={hoodUrl}
            width="400"
            height="400"
            // What wraps his head covers his cheeks too, and goes down inside the collar.
            clipPath={look.headwear?.wrap ? undefined : `url(#${id}collar)`}
          />
        )}
        {/* More of his clothes under the picture, for when the camera steps back. */}
        <g transform="translate(0 1597) scale(1 -3)">
          {backUrl && <image href={backUrl} width="400" height="400" />}
          {hoodUrl && <image href={hoodUrl} width="400" height="400" />}
        </g>
      </g>
    </svg>
  )
}
