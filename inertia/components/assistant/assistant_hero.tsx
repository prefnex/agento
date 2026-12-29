import { useMemo, type ReactNode } from 'react'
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
  /** Sits on the character's edge (the edit link). */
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
    <div className="flex flex-col items-center gap-2.5 px-5 pb-5 text-center">
      <div className="relative">
        <AssistantCharacter
          expression={expression}
          size={144}
          preset={preset}
          label={t('common.assistant.avatar.label')}
          onPoke={poke}
        />
        {action}
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <p className="text-foreground text-[17px] font-semibold tracking-tight">{name}</p>
        <span className="bg-muted/70 text-muted-foreground inline-flex items-center gap-1.5 rounded-pill px-2.5 py-0.5 text-[11px] font-medium">
          <span
            className={cn(
              'inline-block size-1.5 rounded-full',
              status === 'paused' || expression === 'approval' || expression === 'problem'
                ? 'bg-warning'
                : status === 'working' || working.has(expression)
                  ? 'bg-brand'
                  : 'bg-success'
            )}
          />
          <span>{label}</span>
        </span>
      </div>
    </div>
  )
}
