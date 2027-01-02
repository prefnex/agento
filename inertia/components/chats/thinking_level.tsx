import { useState, type CSSProperties } from 'react'
import { Popover } from '@base-ui/react/popover'
import { useRouter } from '@adonisjs/inertia/react'
import AssistantAvatar, { type AssistantMood } from '~/components/assistant/assistant_avatar'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'

type Level = Data.Chats.ChatConversation['thinkingLevel']

const LEVELS = [
  { id: 'low', mood: 'calm' },
  { id: 'medium', mood: 'think' },
  { id: 'high', mood: 'read' },
  { id: 'max', mood: 'act' },
] as const satisfies readonly { id: Level; mood: AssistantMood }[]

const BARS = ['h-[5px]', 'h-2', 'h-[11.5px]', 'h-[15px]']

/** How hard the assistant thinks in this chat (P005 ACC-54). */
export default function ThinkingLevel({
  conversationId,
  level,
  avatarPreset,
}: {
  conversationId: string
  level: Level
  avatarPreset: string
}) {
  const { t, direction } = useTranslation()
  const router = useRouter()
  /** What was picked here, until the server says the same. */
  const [picked, setPicked] = useState<Level | null>(null)
  const at = Math.max(
    0,
    LEVELS.findIndex(({ id }) => id === (picked ?? level))
  )
  const { id: shown, mood } = LEVELS[at]
  const name = (id: Level) => t(`conversations.thinking.${id}`)

  const pick = (next: Level) => {
    if (next === shown) return
    setPicked(next)
    router.put(
      { route: 'chats.thinking.update', routeParams: { id: conversationId } },
      { level: next },
      {
        // Beside a message that is on its way, which it must not cancel.
        async: true,
        preserveScroll: true,
        preserveState: true,
        showProgress: false,
        only: ['conversation'],
        onError: () => setPicked(null),
      }
    )
  }

  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`${t('conversations.thinking.title')}: ${name(shown)}`}
        className="hover:bg-muted aria-expanded:bg-muted focus-visible:ring-ring inline-flex h-11 items-center gap-2 rounded-full px-3.5 text-[15px] transition-colors outline-none focus-visible:ring-2"
      >
        <span aria-hidden="true" className="flex items-end gap-[2.5px]">
          {BARS.map((height, index) => (
            <span
              key={height}
              className={cn(
                'w-[3.5px] rounded-[2px] bg-current transition-opacity',
                height,
                index > at && 'opacity-25'
              )}
            />
          ))}
        </span>
        {name(shown)}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={10} className="z-40">
          <Popover.Popup className="bg-card text-card-foreground border-border shadow-elevation-3 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-1.5 rounded-[22px] border p-4.5 outline-none">
            <div className="flex items-center gap-3.5">
              <AssistantAvatar preset={avatarPreset} size={56} mood={mood} className="shrink-0" />
              <div className="min-w-0">
                <Popover.Title className="text-lg leading-snug font-semibold">
                  {name(shown)}
                </Popover.Title>
                <Popover.Description className="text-muted-foreground min-h-11 text-sm leading-normal">
                  {t(`conversations.thinking.${shown}About`)}
                </Popover.Description>
              </div>
            </div>
            <input
              type="range"
              dir={direction}
              min={0}
              max={LEVELS.length - 1}
              step={1}
              value={at}
              onChange={(event) => pick(LEVELS[event.currentTarget.valueAsNumber].id)}
              aria-label={t('conversations.thinking.title')}
              aria-valuetext={name(shown)}
              className="level-range"
              style={{ '--at': at / (LEVELS.length - 1) } as CSSProperties}
            />
            <div className="flex justify-between">
              {LEVELS.map(({ id }) => (
                <button
                  key={id}
                  type="button"
                  tabIndex={-1}
                  onClick={() => pick(id)}
                  className={cn(
                    'min-h-8 min-w-11 text-[13px]',
                    id === shown ? 'font-semibold' : 'text-muted-foreground'
                  )}
                >
                  {name(id)}
                </button>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
