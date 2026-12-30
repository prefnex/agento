import type { TurnActivity } from '~/hooks/use_turn_activity'
import { useTranslation } from '~/hooks/use_translation'

const DOTS = ['', '[animation-delay:150ms]', '[animation-delay:300ms]']

/** The assistant is on it: thinking, searching, working, or writing its reply. */
export default function TurnIndicator({ activity }: { activity: TurnActivity | 'talking' }) {
  const { t } = useTranslation()
  return (
    <div
      role="status"
      className="bg-muted text-muted-foreground inline-flex items-center gap-2 rounded-xl rounded-es-[6px] px-4 py-2.5 text-sm"
    >
      <span>{t(`common.assistant.expression.${activity}`)}</span>
      <span aria-hidden="true" className="inline-flex items-center gap-1">
        {DOTS.map((delay) => (
          <span
            key={delay}
            className={`size-1.5 animate-pulse rounded-full bg-current motion-reduce:animate-none ${delay}`}
          />
        ))}
      </span>
    </div>
  )
}
