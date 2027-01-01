import type { ReactNode } from 'react'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

/** The files of the assistant's mind, in the order they sit in his head (ACC-45). */
export const ASSISTANT_FILES = ['soul', 'style', 'memory'] as const
export type AssistantFile = (typeof ASSISTANT_FILES)[number]

export const fileName = (file: AssistantFile) => file.toUpperCase()

export const FILE_SHAPES: Record<AssistantFile, string> = {
  // A drop: what he is made of.
  soul: 'M12 2.5c4 4.3 6.8 7.5 6.8 11.3a6.8 6.8 0 0 1-13.6 0C5.2 10 8 6.8 12 2.5z',
  // A word with a smile.
  style:
    'M12 4c5 0 8.5 3 8.5 7s-3.5 7-8.5 7c-1 0-2-.1-2.9-.4L4.5 20l1.1-3.9A6.6 6.6 0 0 1 3.5 11c0-4 3.5-7 8.5-7zM8.5 11.2q3.5 3.4 7 0',
  // Things that lead to one another.
  memory:
    'M8.3 7.9l6.5-1.3M7.2 9.7l3.3 6M16.5 8.5l-3.7 7M8.5 8a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0zM20 6a2.6 2.6 0 1 1-5.2 0A2.6 2.6 0 0 1 20 6zM14.2 18a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0z',
}

export function FileShape({
  file,
  isEmpty = false,
  className,
}: {
  file: AssistantFile
  /** Nothing is written in it yet: only its outline shows. */
  isEmpty?: boolean
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      data-mind={file}
      fill={isEmpty || file === 'style' ? 'none' : 'currentColor'}
      stroke="currentColor"
      strokeWidth={isEmpty ? 1.6 : 2}
      strokeDasharray={isEmpty ? '2.6 3.2' : undefined}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('shrink-0', className)}
    >
      <path d={FILE_SHAPES[file]} />
    </svg>
  )
}

/**
 * The assistant with his three files showing through his forehead. The open
 * one glows, and he looks at it. His hat is off: it would cover them.
 */
export function OpenHead({
  avatarPreset,
  size,
  open,
  written,
  renderFile = (_, shape) => shape,
}: {
  avatarPreset: string
  size: number
  open?: AssistantFile
  /** In the welcome: these glow, and the others are still empty (ACC-47). */
  written?: readonly AssistantFile[]
  /** Wraps a shape, to make it a link. */
  renderFile?: (file: AssistantFile, shape: ReactNode) => ReactNode
}) {
  const { direction } = useTranslation()
  const towardsEnd = open ? ASSISTANT_FILES.indexOf(open) - 1 : 0
  const x = towardsEnd * (direction === 'rtl' ? -4 : 4)
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <AssistantAvatar
        preset={avatarPreset}
        size={size}
        hasHat={false}
        gaze={open ? { x, y: 3 } : undefined}
      />
      <div className="absolute inset-x-[18%] top-1/5 flex justify-between text-white">
        {ASSISTANT_FILES.map((file) => (
          <span
            key={file}
            className={cn(
              'ease-spring transition-[translate,scale,opacity] duration-300 motion-reduce:transition-none',
              file === 'style' && '-translate-y-1/4',
              open === file ? 'mind-shape-lit scale-140' : 'mind-shape',
              written?.includes(file) && 'mind-shape-lit scale-110',
              open && open !== file && 'opacity-70'
            )}
          >
            {renderFile(
              file,
              <span
                className="flex items-center justify-center"
                style={{ width: size * 0.18, height: size * 0.18 }}
              >
                <FileShape
                  file={file}
                  isEmpty={written !== undefined && !written.includes(file)}
                  className="size-3/5"
                />
              </span>
            )}
          </span>
        ))}
      </div>
    </div>
  )
}

/** His head rising from behind the sheet under it, down to his mouth. */
export function HeadOverSheet({
  avatarPreset,
  size,
  written,
  className,
}: {
  avatarPreset: string
  size: number
  written: readonly AssistantFile[]
  className?: string
}) {
  return (
    <div
      className={cn('mx-auto overflow-hidden', className)}
      style={{ width: size, height: size * 0.73 }}
    >
      <OpenHead avatarPreset={avatarPreset} size={size} written={written} />
    </div>
  )
}
