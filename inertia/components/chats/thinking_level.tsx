import { useState } from 'react'
import { Menu } from '@base-ui/react/menu'
import { useRouter } from '@adonisjs/inertia/react'
import { Brain, Check } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown_menu'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

type Level = Data.Chats.ChatConversation['thinkingLevel']

const LEVELS = ['low', 'medium', 'high', 'max'] as const satisfies readonly Level[]

/**
 * How hard the assistant thinks in this chat (P005 ACC-54). A quiet list: nothing in it
 * fills up, so no level looks like an unfinished one.
 */
export default function ThinkingLevel({
  conversationId,
  level,
}: {
  conversationId: string
  level: Level
}) {
  const { t } = useTranslation()
  const router = useRouter()
  /** What was picked here, until the server says the same. */
  const [picked, setPicked] = useState<Level | null>(null)
  const shown = picked ?? level
  const title = t('conversations.thinking.title')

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
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${title}: ${t(`conversations.thinking.${shown}`)}`}
        title={title}
        className="text-muted-foreground hover:bg-muted hover:text-foreground aria-expanded:bg-muted focus-visible:ring-ring inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors outline-none focus-visible:ring-2"
      >
        <Brain className="size-4" aria-hidden="true" />
        {t(`conversations.thinking.${shown}`)}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" sideOffset={8} className="w-56">
        <Menu.RadioGroup value={shown} onValueChange={pick} aria-label={title}>
          {LEVELS.map((id) => (
            <Menu.RadioItem
              key={id}
              value={id}
              closeOnClick
              className="data-highlighted:bg-accent flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 outline-none select-none"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm leading-snug">
                  {t(`conversations.thinking.${id}`)}
                </span>
                <span className="text-muted-foreground block text-xs leading-snug">
                  {t(`conversations.thinking.${id}About`)}
                </span>
              </span>
              <Menu.RadioItemIndicator>
                <Check className="size-4" aria-hidden="true" />
              </Menu.RadioItemIndicator>
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
