import { Badge } from '~/components/ui/badge'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'
import type { AssistantStatusState } from '~/components/assistant/assistant_avatar'

export interface AssistantStatusValue {
  state: AssistantStatusState
  taskTitle: string | null
}

const variantByState: Record<AssistantStatusState, 'neutral' | 'brand' | 'warning'> = {
  idle: 'neutral',
  working: 'brand',
  paused: 'warning',
}

/**
 * Live assistant status pill (ACC-28) on `ui/badge`. Labels come from the
 * shared `common` namespace so the badge renders correctly in the rail
 * and mobile bar on pages that only receive `common` messages.
 */
export default function AssistantStatusBadge({
  status,
  className,
}: {
  status: AssistantStatusValue
  className?: string
}) {
  const { t } = useTranslation()
  const label =
    status.state === 'paused'
      ? t('common.assistant.status.paused')
      : status.state === 'working'
        ? status.taskTitle
          ? t('common.assistant.status.workingOn', { task: status.taskTitle })
          : t('common.assistant.status.working')
        : t('common.assistant.status.idle')

  return (
    <Badge variant={variantByState[status.state]} className={cn('max-w-full', className)}>
      <span className="truncate">{label}</span>
    </Badge>
  )
}
