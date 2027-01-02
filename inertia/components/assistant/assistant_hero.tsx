import { useMemo, type ReactNode } from 'react'
import { Link } from '@adonisjs/inertia/react'
import { parseAvatarPreset } from '#theme/avatar_parts'
import type { AssistantStatusState } from '~/components/assistant/assistant_avatar'
import AssistantCharacter from '~/components/assistant/assistant_character'
import { useAssistantExpression } from '~/hooks/use_assistant_expression'
import { useTranslation } from '~/hooks/use_translation'
import type { CharacterExpression } from '~/lib/assistant_expression'
import { cn } from '~/lib/utils'

/** Expressions worth naming in the status pill, and the ones that are work. */
const named: ReadonlySet<CharacterExpression> = new Set([
  'thinking',
  'searching',
  'coding',
  'talking',
  'listening',
  'approval',
  'problem',
])
const working: ReadonlySet<CharacterExpression> = new Set([
  'thinking',
  'searching',
  'coding',
  'talking',
])

/**
 * The assistant's identity block in the chats panel: the character, the
 * name, and what he is doing now (ACC-36). Keeps the expression state
 * here so a change never re-renders the whole workspace.
 */
export default function AssistantHero({
  name,
  avatarPreset,
  status,
  approvalWaiting,
  draftText,
  action,
}: {
  name: string
  avatarPreset: string
  status: AssistantStatusState
  approvalWaiting: boolean
  draftText: string | null
  /** At the end of the row (closing the panel). */
  action?: ReactNode
}) {
  const { t } = useTranslation()
  const preset = useMemo(() => parseAvatarPreset(avatarPreset), [avatarPreset])
  const { expression, poke } = useAssistantExpression({
    paused: status === 'paused',
    approvalWaiting,
    draftText,
  })
  const label =
    status !== 'paused' && named.has(expression)
      ? t(`common.assistant.expression.${expression}`)
      : t(`common.assistant.status.${status}`)

  return (
    <div className="flex items-center gap-4 ps-5 pe-3 pt-5 pb-4">
      <AssistantCharacter
        expression={expression}
        size={104}
        preset={preset}
        label={t('common.assistant.avatar.label')}
        onPoke={poke}
      />
      <div className="min-w-0 flex-1">
        <h2 dir="auto" className="truncate text-[22px] leading-snug font-semibold">
          {name}
        </h2>
        <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
          <span
            className={cn(
              'size-1.5 rounded-full',
              status === 'paused' || expression === 'approval' || expression === 'problem'
                ? 'bg-warning'
                : status === 'working' || working.has(expression)
                  ? 'bg-brand'
                  : 'bg-success'
            )}
          />
          {label}
        </p>
        <Link
          route="settings.assistant.show"
          className="text-brand inline-flex min-h-9 items-center text-[15px] hover:underline"
        >
          {t('conversations.panel.look')}
        </Link>
      </div>
      {action}
    </div>
  )
}
