import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { serializeAvatarPreset, type AvatarPreset } from '#theme/avatar_parts'
import approval from '~/assets/assistant/approval.mp4'
import bored from '~/assets/assistant/bored.mp4'
import celebrating from '~/assets/assistant/celebrating.mp4'
import coding from '~/assets/assistant/coding.mp4'
import codingIntro from '~/assets/assistant/coding-intro.mp4'
import coffee from '~/assets/assistant/coffee.mp4'
import greeting from '~/assets/assistant/greeting.mp4'
import happy from '~/assets/assistant/happy.mp4'
import listening from '~/assets/assistant/listening.mp4'
import loving from '~/assets/assistant/loving.mp4'
import peeking from '~/assets/assistant/peeking.mp4'
import problem from '~/assets/assistant/problem.mp4'
import reading from '~/assets/assistant/reading.mp4'
import running from '~/assets/assistant/running.mp4'
import scared from '~/assets/assistant/scared.mp4'
import searching from '~/assets/assistant/searching.mp4'
import sleeping from '~/assets/assistant/sleeping.mp4'
import thinking from '~/assets/assistant/thinking.mp4'
import yawning from '~/assets/assistant/yawning.mp4'
import LiveFace from '~/components/assistant/live_face'
import type { AssistantClip, CharacterExpression } from '~/lib/assistant_expression'
import { characterLook } from '~/lib/character_look'
import {
  closeLoop,
  HEAD_AT_REST,
  headBetween,
  headOfPose,
  moveHead,
  smooth,
  SWAP_MS,
  swapSteps,
  type Head,
} from '~/lib/character_swap'
import { createCharacterStage, POSE_SIZE, type CharacterStage } from '~/lib/character_stage'
import { prefersReducedMotion } from '~/lib/theme_preview'
import { cn } from '~/lib/utils'

/** The measured head and eyes, clip by clip, frame by frame. */
type Poses = typeof import('~/assets/assistant/poses.json')

interface Clip {
  src: string
  poses: keyof Poses
  /** The frame that stands for the whole clip under reduced motion. */
  still: number
  /** Plays once before the looping clip. */
  intro?: Clip
  /** See `createCharacterStage`. */
  front?: 'glass' | 'still'
  mirror?: false
  /** His own arm is up too, so he cannot raise it: he fades in once the camera is there. */
  fades?: true
}

const clips: Record<AssistantClip, Clip> = {
  // The check mark on the card must read the same in RTL.
  approval: { src: approval, poses: 'approval', still: 50, mirror: false },
  bored: { src: bored, poses: 'bored', still: 24, front: 'glass' },
  celebrating: { src: celebrating, poses: 'celebrating', still: 12, front: 'still' },
  coding: {
    src: coding,
    poses: 'coding',
    still: 40,
    intro: { src: codingIntro, poses: 'codingIntro', still: 0 },
  },
  coffee: { src: coffee, poses: 'coffee', still: 4 },
  greeting: { src: greeting, poses: 'greeting', still: 60 },
  happy: { src: happy, poses: 'happy', still: 60 },
  listening: { src: listening, poses: 'listening', still: 30, fades: true },
  loving: { src: loving, poses: 'loving', still: 40 },
  peeking: { src: peeking, poses: 'peeking', still: 70, front: 'glass' },
  problem: { src: problem, poses: 'problem', still: 60 },
  reading: { src: reading, poses: 'reading', still: 20 },
  running: { src: running, poses: 'running', still: 4 },
  scared: { src: scared, poses: 'scared', still: 75 },
  searching: { src: searching, poses: 'searching', still: 60 },
  sleeping: { src: sleeping, poses: 'sleeping', still: 50 },
  thinking: { src: thinking, poses: 'thinking', still: 30 },
  yawning: { src: yawning, poses: 'yawning', still: 64 },
}

const FPS = 24
/** `poses.json` holds whole numbers: tenths of a unit, and thousandths. */
const POSE_SCALE = [10, 10, 1000, 1000, 1000, 10, 10, 10, 10, 10, 10, 1000] as const

/** How long a clip may go without a frame worth drawing before the live face takes over. */
const PATIENCE_MS = 400
/** The live face; clip layers count up from 1. */
const LIVE = 0

type Layer = {
  id: number
  clip: Clip
  file: Blob
  poses: Poses
  mirror: boolean
  loop: boolean
  /** Swaps in with no fade: the loop picks up exactly where its intro ends. */
  cut: boolean
}

const clipFiles = new Map<string, Promise<Blob>>()

/** Each clip downloads once, the first time he needs it. */
function loadClip(src: string): Promise<Blob> {
  let file = clipFiles.get(src)
  if (!file) {
    file = fetch(src).then((response) => {
      if (!response.ok) {
        throw new Error(`Clip failed to load: ${response.status}`)
      }
      return response.blob()
    })
    file.catch(() => clipFiles.delete(src))
    clipFiles.set(src, file)
  }
  return file
}

function motionAllowed(): boolean {
  return !prefersReducedMotion() && document.documentElement.dataset.motion !== 'reduced'
}

/** Follows both the system setting and the user's own reduced-motion choice. */
function subscribeToMotion(onChange: () => void): () => void {
  const query = window.matchMedia('(prefers-reduced-motion: reduce)')
  const observer = new MutationObserver(onChange)
  query.addEventListener('change', onChange)
  observer.observe(document.documentElement, { attributeFilter: ['data-motion'] })
  return () => {
    query.removeEventListener('change', onChange)
    observer.disconnect()
  }
}

/** One picture of him on the page, and where his head is in it right now. */
interface Picture {
  node: HTMLElement
  /** Where the picture has it. */
  head: Head
  /** Where it belongs: elsewhere only while a clip goes back to its start. */
  at: Head
  /** A swap is placing it. */
  isMoving: boolean
  /** How far up what he holds is, for a clip that can lower it. */
  held: number | null
  /** See `Clip`. */
  fades: boolean
  raise?: (part: number) => void
}

function place(picture: Picture, at: Head) {
  picture.node.style.transform =
    at === picture.head ? '' : moveHead(picture.head, at, picture.node.offsetWidth)
}

function hold(picture: Picture, part: number) {
  if (picture.held !== null && picture.held !== part) {
    picture.held = part
    picture.raise?.(part)
  }
}

/**
 * Swaps two pictures of him as if it were one: his head goes from where it
 * was to where the new picture has it, both pictures following. The new one
 * comes in while the old one is still whole, and only then does the old one
 * go, since fading both at once would let the background through halfway.
 * What he holds waits for the camera (see `swapSteps`), and until it is in
 * place the live face stays behind him, to fill the hole it leaves.
 * The steps are ours, because WebKitGTK shows the old picture again for one
 * frame when a CSS transition ends.
 */
function useSwap(pictures: RefObject<Map<number, Picture>>, shownId: number, isInstant: boolean) {
  const lastShown = useRef(shownId)
  /** Where the head is during a swap, for another swap to go on from. */
  const midway = useRef<Head | null>(null)
  const instant = useRef(isInstant)
  useEffect(() => {
    instant.current = isInstant
  }, [isInstant])
  useEffect(() => {
    const from = midway.current ?? pictures.current.get(lastShown.current)?.at
    if (lastShown.current === shownId) {
      return
    }
    lastShown.current = shownId
    const start = performance.now()
    const isCut = instant.current
    const atStart = new Map(
      [...pictures.current].map(([id, { node, held }]) => [
        id,
        { opacity: Number(node.style.opacity), held: held ?? 0 },
      ])
    )
    const lowers = [...atStart].some(
      ([id, { opacity, held }]) => id !== shownId && opacity > 0 && held > 0
    )
    const next = pictures.current.get(shownId)
    const isRaising = (next?.held ?? 1) < 1
    const isFilled = lowers || next?.fades
    /** How much of the live face shows behind two clips, or behind one and what it holds. */
    const behind = (before: number, camera: number, raised: number) =>
      (isFilled ? 1 : before) * (1 - smooth(isRaising ? raised * 3 - 2 : camera * 2 - 1))
    let frame = 0
    const step = () => {
      const { lowered, camera, raised, isOver } = swapSteps(
        isCut ? SWAP_MS : performance.now() - start,
        lowers
      )
      const shown = pictures.current.get(shownId)
      const at = shown && from && camera < 1 ? headBetween(from, shown.at, smooth(camera)) : null
      midway.current = at
      for (const [id, picture] of pictures.current) {
        const before = atStart.get(id) ?? { opacity: 0, held: 0 }
        picture.isMoving = at !== null
        hold(
          picture,
          id === shownId
            ? before.held + (1 - before.held) * smooth(raised)
            : before.held * (1 - smooth(lowered))
        )
        picture.node.style.opacity = String(
          picture.fades
            ? Math.min(1, (picture.held ?? 1) * 1.4)
            : id === shownId
              ? id === LIVE && lowers
                ? 1
                : before.opacity + (1 - before.opacity) * smooth(camera * 2)
              : id === LIVE
                ? behind(before.opacity, camera, raised)
                : before.opacity * (1 - smooth(camera * 2 - 1))
        )
        place(picture, at ?? (id === LIVE && shown && !isOver ? shown.at : picture.at))
      }
      if (!isOver) {
        frame = requestAnimationFrame(step)
      }
    }
    step()
    return () => cancelAnimationFrame(frame)
  }, [pictures, shownId])
}

/**
 * Agento's slime character (ACC-36) in a thin neutral ring, on a
 * transparent background so it sits on light and dark alike, dressed in
 * the user's look (ACC-28). `idle` and `talking` are the live face that
 * follows the pointer; every other expression is a clip that fades in over
 * it once its first frame is drawn, so a slow or failed download, or a
 * video that loses its colors, just leaves the live face. Reduced motion shows one frame (UI-42).
 */
export default function AssistantCharacter({
  expression,
  size,
  preset,
  label,
  onPoke,
}: {
  expression: CharacterExpression
  size: number
  preset: AvatarPreset
  label: string
  onPoke?: () => void
}) {
  const animated = useSyncExternalStore(subscribeToMotion, motionAllowed, () => false)
  const rootRef = useRef<HTMLButtonElement | null>(null)
  const liveRef = useRef<HTMLSpanElement | null>(null)
  const pictures = useRef(new Map<number, Picture>())
  useEffect(() => {
    if (liveRef.current) {
      pictures.current.set(LIVE, {
        node: liveRef.current,
        head: HEAD_AT_REST,
        at: HEAD_AT_REST,
        isMoving: false,
        held: null,
        fades: false,
      })
    }
  }, [])
  const lastId = useRef(LIVE)
  /** Layers below this id were called off before they could show. */
  const wantedFrom = useRef(LIVE)
  const [layers, setLayers] = useState<Layer[]>([])
  const [shownId, setShownId] = useState(LIVE)

  const isLive = expression === 'idle' || expression === 'talking'

  useEffect(() => {
    let cancelled = false
    const play = async () => {
      wantedFrom.current = lastId.current + 1
      if (isLive) {
        setShownId(LIVE)
        return
      }
      // The panel is hidden on small screens: nothing to download there.
      if (!rootRef.current?.offsetParent) {
        return
      }
      const clip = clips[expression]
      const intro = animated ? clip.intro : undefined
      const [{ default: poses }, file, introFile] = await Promise.all([
        import('~/assets/assistant/poses.json'),
        loadClip(clip.src),
        intro && loadClip(intro.src),
      ])
      if (cancelled) return
      const mirror = clip.mirror !== false
      const next: Layer[] = []
      if (intro && introFile) {
        next.push({ id: 0, clip: intro, file: introFile, poses, mirror, loop: false, cut: false })
      }
      next.push({ id: 0, clip, file, poses, mirror, loop: true, cut: next.length > 0 })
      for (const layer of next) {
        lastId.current += 1
        layer.id = lastId.current
      }
      setLayers((current) => [...current, ...next])
    }
    play().catch(() => {
      if (!cancelled) setShownId(LIVE)
    })
    return () => {
      cancelled = true
    }
  }, [expression, isLive, animated])

  // Drop the layers under the one on screen once they have faded.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setLayers((current) => {
        const keepFrom = shownId === LIVE ? wantedFrom.current : shownId
        const kept = current.filter((layer) => layer.id >= keepFrom)
        return kept.length === current.length ? current : kept
      })
    }, SWAP_MS + 60)
    return () => window.clearTimeout(timer)
  }, [shownId])

  const show = (id: number) => {
    if (id >= wantedFrom.current) {
      setShownId((current) => Math.max(current, id))
    }
  }
  const giveUp = (id: number) => {
    if (id >= wantedFrom.current) {
      wantedFrom.current = lastId.current + 1
      setShownId(LIVE)
    }
  }
  const isCut = layers.some((layer) => layer.id === shownId && layer.cut)
  useSwap(pictures, shownId, isCut || !animated)

  return (
    <button
      ref={rootRef}
      type="button"
      onClick={onPoke}
      aria-label={label}
      data-slot="assistant-character"
      data-expression={expression}
      className="border-border focus-visible:ring-ring/50 relative block shrink-0 cursor-pointer overflow-hidden rounded-full border-2 outline-none focus-visible:ring-[3px]"
      style={{ width: size, height: size }}
    >
      <span
        ref={liveRef}
        className="absolute inset-0 block will-change-[opacity] rtl:-scale-x-100"
        style={{ opacity: 1 }}
      >
        <LiveFace
          preset={preset}
          animated={animated && shownId === LIVE}
          talking={expression === 'talking'}
          onHead={(head) => {
            const live = pictures.current.get(LIVE)
            if (live) live.head = live.at = head
          }}
        />
      </span>
      {layers.map((layer) => (
        <ClipLayer
          // A new look is a new picture of the same clip.
          key={`${layer.id} ${serializeAvatarPreset(preset)}`}
          layer={layer}
          preset={preset}
          size={size}
          animated={animated}
          shown={layer.id === shownId}
          pictures={pictures}
          // A clip with an intro waits, on its first frame, for it to end.
          onReady={layer.cut ? undefined : () => show(layer.id)}
          onEnded={() => show(layer.id + 1)}
          onBroken={() => giveUp(layer.id)}
        />
      ))}
    </button>
  )
}

function framesOf(layer: Layer): number {
  return layer.poses[layer.clip.poses].length / POSE_SIZE
}

function poseAt(layer: Layer, frame: number): number[] {
  const all = layer.poses[layer.clip.poses]
  const last = framesOf(layer) - 1
  const start = Math.min(last, Math.max(0, frame)) * POSE_SIZE
  return POSE_SCALE.map((scale, index) => all[start + index] / scale)
}

function ClipLayer({
  layer,
  preset,
  size,
  animated,
  shown,
  pictures,
  onReady,
  onEnded,
  onBroken,
}: {
  layer: Layer
  preset: AvatarPreset
  size: number
  animated: boolean
  shown: boolean
  pictures: RefObject<Map<number, Picture>>
  onReady?: () => void
  onEnded: () => void
  onBroken: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  // From here on `useSwap` moves it. Only a new look mounts on screen.
  const [opacity] = useState(shown ? 1 : 0)
  const events = useRef({ onReady, onEnded, onBroken })
  useEffect(() => {
    events.current = { onReady, onEnded, onBroken }
  })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }
    let stage: CharacterStage | null = null
    const look = characterLook(preset)
    const zoom = look.headwear?.zoom ?? 1
    const frames = framesOf(layer)
    const first = headOfPose(poseAt(layer, 0), zoom)
    const last = headOfPose(poseAt(layer, frames - 1), zoom)
    const picture: Picture = {
      node: canvas,
      head: HEAD_AT_REST,
      at: HEAD_AT_REST,
      isMoving: false,
      // The way into work lifts the laptop itself, and the work goes on from there.
      held: layer.clip.front ? null : shown || layer.cut || !layer.loop ? 1 : 0,
      fades: layer.clip.fades ?? false,
      raise: (part) => {
        if (!layer.clip.fades) stage?.raise(part)
      },
    }
    const all = pictures.current
    all.set(layer.id, picture)
    let stopped = false
    let ready = false
    let lostSince = 0
    const url = URL.createObjectURL(layer.file)
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.loop = layer.loop
    // WebKitGTK, which the desktop app runs on, never plays a video outside the page.
    video.className = 'pointer-events-none absolute inset-0 size-full opacity-0'
    canvas.before(video)
    videoRef.current = video

    const paint = (seconds: number) => {
      if (stopped || !stage) return
      const frame = Math.min(frames - 1, Math.floor(seconds * FPS + 0.01))
      const pose = poseAt(layer, frame)
      if (!stage.draw(video, pose)) {
        // The first frame is often still empty while another clip plays, so
        // look again; after that, the next frame comes by itself.
        lostSince ||= performance.now()
        if (performance.now() - lostSince > PATIENCE_MS) {
          stopped = true
          video.pause()
          events.current.onBroken()
        } else if (!ready) {
          requestAnimationFrame(() => paint(video.currentTime))
        }
        return
      }
      lostSince = 0
      picture.head = headOfPose(pose, zoom)
      picture.at =
        layer.loop && animated ? closeLoop(picture.head, first, last, frame, frames) : picture.head
      if (!picture.isMoving) place(picture, picture.at)
      if (!ready) {
        ready = true
        events.current.onReady?.()
      }
    }
    // The callback names the very frame on screen, so the accessories never
    // trail his head by one.
    const follow = () => {
      if (stopped) return
      if ('requestVideoFrameCallback' in video) {
        video.requestVideoFrameCallback((_now, frame) => {
          paint(frame.mediaTime)
          follow()
        })
      } else {
        requestAnimationFrame(() => {
          paint(canvas.isConnected ? (videoRef.current?.currentTime ?? 0) : 0)
          follow()
        })
      }
    }
    const start = async () => {
      const loaded = new Promise((resolve, reject) => {
        video.addEventListener('loadeddata', resolve, { once: true })
        video.addEventListener('error', reject, { once: true })
      })
      video.src = url
      ;[stage] = await Promise.all([createCharacterStage(canvas, look, layer.clip.front), loaded])
      if (stopped) {
        stage.dispose()
        return
      }
      if (picture.held !== null) picture.raise?.(picture.held)
      if (!animated) {
        video.addEventListener('seeked', () => paint(video.currentTime), { once: true })
        video.currentTime = (layer.clip.still + 0.5) / FPS
        return
      }
      // Moving before it fades in, or he would freeze on the first frame.
      if (!layer.cut) {
        video.play().catch(() => undefined)
      }
      paint(video.currentTime)
      follow()
      video.addEventListener('ended', () => events.current.onEnded())
    }
    // Without the clip he simply stays on the live face.
    start().catch(() => undefined)

    return () => {
      if (all.get(layer.id) === picture) all.delete(layer.id)
      stopped = true
      video.pause()
      video.removeAttribute('src')
      video.load()
      video.remove()
      videoRef.current = null
      URL.revokeObjectURL(url)
      stage?.dispose()
    }
    // The key holds the look, and a layer never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animated])

  // A browser that refuses to play (a phone saving power) keeps the first frame.
  useEffect(() => {
    if (shown && animated) {
      videoRef.current?.play().catch(() => undefined)
    }
  }, [shown, animated])

  const pixels = Math.round(size * Math.min(2, window.devicePixelRatio || 1))
  return (
    <canvas
      ref={canvasRef}
      width={pixels}
      height={pixels}
      className={cn(
        'absolute inset-0 size-full will-change-[opacity]',
        layer.mirror && 'rtl:-scale-x-100'
      )}
      style={{ opacity }}
    />
  )
}
