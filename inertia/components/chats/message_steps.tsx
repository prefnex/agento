import { createElement, useId, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleAlert, Hand } from 'lucide-react'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import MessageMarkdown from '~/components/chats/message_markdown'
import { useTranslation } from '~/hooks/use_translation'
import { formatNumber } from '~/lib/format'
import { stepIcon, stepMood, workKind, type MessageWork, type WorkStep } from '~/lib/work_steps'
import { cn } from '~/lib/utils'

function useStepText() {
  const { t, locale } = useTranslation()
  const named = (group: 'tool' | 'device', name: string | null) => {
    const key = `conversations.work.${group}.${name}`
    const title = t(key)
    return title === key ? t(`conversations.work.${group}.other`) : title
  }
  return {
    title: ({ kind, name }: WorkStep) =>
      kind === 'thinking' ? t('conversations.work.thinking') : named(kind, name),
    lasting: (seconds: number) => {
      const isLong = seconds >= 90
      const count = Math.max(1, isLong ? Math.round(seconds / 60) : seconds)
      return t(`conversations.work.${isLong ? 'minutes' : 'seconds'}`, {
        count,
        number: formatNumber(count, locale),
      })
    },
    short: (seconds: number) =>
      formatNumber(seconds, locale, { style: 'unit', unit: 'second', unitDisplay: 'narrow' }),
    characters: (count: number) =>
      t('conversations.work.characters', { count, number: formatNumber(count, locale) }),
  }
}

function Step({ step }: { step: WorkStep }) {
  const text = useStepText()
  const isRunning = step.status === 'running'
  return (
    <li
      className={cn(
        'work-step',
        isRunning && 'work-step-new',
        step.status === 'failed' && 'text-destructive'
      )}
    >
      <span className="text-muted-foreground grid size-6 shrink-0 place-items-center">
        {createElement(stepIcon(step), { 'aria-hidden': true, 'className': 'size-4.5' })}
      </span>
      <div className="min-w-0 flex-1">
        <span className={cn(isRunning && 'text-shimmer')}>{text.title(step)}</span>
        {step.detail ? (
          step.kind === 'thinking' ? (
            <div className="work-thought">
              <MessageMarkdown text={step.detail} />
            </div>
          ) : (
            <p dir="auto" className="text-muted-foreground text-sm">
              {step.detail}
            </p>
          )
        ) : null}
        {step.characters ? (
          <p className="text-muted-foreground text-sm">{text.characters(step.characters)}</p>
        ) : null}
      </div>
      {step.seconds ? (
        <span className="text-muted-foreground shrink-0 text-[13px] tabular-nums">
          {text.short(step.seconds)}
        </span>
      ) : null}
    </li>
  )
}

/**
 * What the assistant did for a message, folded into one line that opens (ACC-52, ACC-53).
 * While it runs the line says the step he is on.
 */
export default function MessageSteps({
  work,
  avatarPreset,
  saying,
}: {
  /** Null while nothing but the turn itself has begun. */
  work: MessageWork | null
  avatarPreset: string
  /** In place of the step, while he writes the reply. */
  saying?: string
}) {
  const { t, direction } = useTranslation()
  const text = useStepText()
  const listId = useId()
  const [isOpen, setIsOpen] = useState(false)
  const isRunning = !work || work.status === 'running'
  const last = work?.steps.at(-1)
  const current = last?.status === 'running' ? last : undefined
  const Chevron = direction === 'rtl' ? ChevronLeft : ChevronRight

  const heading = () => {
    if (saying) return saying
    if (!work || isRunning) {
      return current && current.kind !== 'thinking'
        ? text.title(current)
        : t('conversations.work.nowThinking')
    }
    const time = text.lasting(work.seconds)
    return work.status === 'done'
      ? t(`conversations.work.${workKind(work)}`, { time })
      : t(`conversations.work.${work.status}`, { time })
  }
  const face = isRunning ? (
    <AssistantAvatar preset={avatarPreset} size={30} mood={stepMood(current)} />
  ) : null
  const line = <span className={cn('truncate', isRunning && 'text-shimmer')}>{heading()}</span>

  if (!work || work.steps.length === 0) {
    return (
      <div role="status" className="flex min-h-11 items-center gap-2.5 text-[15px]">
        {face}
        {line}
      </div>
    )
  }
  return (
    <div className="w-full max-w-155">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-controls={listId}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex min-h-11 max-w-full items-center gap-2.5 rounded-lg text-start text-[15px] transition-colors outline-none focus-visible:ring-2"
      >
        {face}
        {line}
        <Chevron
          aria-hidden="true"
          className={cn(
            'size-4 shrink-0 transition-transform motion-reduce:transition-none',
            isOpen && (direction === 'rtl' ? '-rotate-90' : 'rotate-90')
          )}
        />
      </button>
      <div
        id={listId}
        // The last reply's steps open under the composer otherwise.
        onTransitionEnd={({ target, currentTarget }) => {
          if (isOpen && target === currentTarget) {
            currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
          }
        }}
        className={cn('work-fold', isOpen && 'work-fold-open')}
      >
        <ol className="min-h-0 overflow-hidden">
          {work.steps.map((step, index) => (
            <Step key={index} step={step} />
          ))}
          {work.status === 'stopped' || work.status === 'failed' ? (
            <li className="work-step text-destructive">
              <span className="grid size-6 shrink-0 place-items-center">
                {work.status === 'stopped' ? (
                  <Hand aria-hidden="true" className="size-4.5" />
                ) : (
                  <CircleAlert aria-hidden="true" className="size-4.5" />
                )}
              </span>
              <span>{t(`conversations.work.${work.status}By`)}</span>
            </li>
          ) : null}
        </ol>
      </div>
    </div>
  )
}
