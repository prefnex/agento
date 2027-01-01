import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { ASSISTANT_FILES, FileShape } from '~/components/assistant/assistant_files'
import { useComposerMove } from '~/hooks/use_composer_move'
import { cn } from '~/lib/utils'

/**
 * How far along its line the caret is, from -1 at the left edge to 1 at the
 * right one. Close enough for his eyes to follow: a word that wrapped early
 * is not accounted for.
 */
function caretAcross(box: HTMLTextAreaElement): number {
  const style = getComputedStyle(box)
  const pen = document.createElement('canvas').getContext('2d')
  const room =
    box.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)
  if (!pen || room <= 0) return 0
  pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const line = box.value.slice(0, box.selectionStart).split('\n').at(-1) ?? ''
  const along = (pen.measureText(line).width % room) / room
  return style.direction === 'rtl' ? 1 - 2 * along : 2 * along - 1
}

/** The three letters that rise from a sleeper, each bigger than the one before. */
const SLEEP_MARKS = ['M3 24h5l-5 6h5', 'M10 14h6l-6 7h6', 'M17 2h8l-8 9h8'] as const

/**
 * The assistant's face over the message box, with small moves of his own
 * (ACC-48): he reads along, dives with the message, plays with the shapes
 * of his files while he works, hops when the reply is there, nods off when the
 * chat is quiet, and wobbles when pressed. Pressing him says nothing the
 * page does not, so he is hidden from screen readers.
 */
export default function ComposerFace({
  avatarPreset,
  paused,
  working,
  text,
  sends,
  textarea,
}: {
  avatarPreset: string
  paused: boolean
  working: boolean
  text: string
  /** How many messages left the box. */
  sends: number
  textarea: RefObject<HTMLTextAreaElement | null>
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const { move, poke } = useComposerMove({ root: rootRef, paused, working, text, sends })

  const [across, setAcross] = useState(0)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (textarea.current) setAcross(caretAcross(textarea.current))
    })
    return () => cancelAnimationFrame(frame)
  }, [text, textarea])

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      data-move={move ?? undefined}
      className="composer-face mx-6 h-10 [clip-path:inset(-200%_-1.5rem_0)]"
      style={{ '--across': across } as CSSProperties}
    >
      <div className="composer-face-side w-16">
        <div
          data-blend
          onClick={move === 'dive' ? undefined : poke}
          className="composer-face-body pointer-events-auto relative size-16"
        >
          <AssistantAvatar
            preset={avatarPreset}
            size={64}
            status={paused ? 'paused' : 'idle'}
            eyes={move === 'hop' ? 'happy' : move === 'rest' ? 'closed' : 'open'}
            gaze={
              move === 'type'
                ? { x: across * 8, y: 5 }
                : move === 'juggle'
                  ? { x: 0, y: -8 }
                  : { x: 0, y: 0 }
            }
            className={cn(
              'transition-transform duration-200 motion-reduce:transition-none',
              text && move !== 'type' && '-translate-y-1.5'
            )}
          />
        </div>
        {move === 'juggle'
          ? ASSISTANT_FILES.map((file) => (
              <FileShape key={file} file={file} className="composer-face-shape text-mind" />
            ))
          : null}
        {move === 'rest' ? (
          <svg viewBox="0 0 28 32" className="composer-face-sleep text-brand">
            {SLEEP_MARKS.map((mark) => (
              <path key={mark} d={mark} />
            ))}
          </svg>
        ) : null}
      </div>
    </div>
  )
}
