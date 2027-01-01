import { useId, useState } from 'react'
import { Form } from '@adonisjs/inertia/react'
import {
  Check,
  ChevronDown,
  CircleAlert,
  Clock,
  LoaderCircle,
  Pencil,
  TriangleAlert,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react'
import ApprovalEdit from '~/components/chats/approval/approval_edit'
import ApprovalPreview from '~/components/chats/approval/approval_preview'
import { approvalKind, type ApprovalCardData } from '~/components/chats/approval/approval_kinds'
import { fieldsOf } from '~/components/chats/approval/approval_details'
import { Button } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate, formatTimeUntil } from '~/lib/format'
import { fileNameInOrder, isolate, withoutMarks } from '~/lib/i18n'
import { cn } from '~/lib/utils'

type Tone = 'brand' | 'destructive' | 'strong' | 'success' | 'warning' | 'muted'

const TILES: Record<Tone, string> = {
  brand: 'bg-brand-soft text-brand',
  destructive: 'bg-destructive-soft text-destructive',
  strong: 'bg-secondary text-foreground',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  muted: 'bg-secondary text-muted-foreground',
}

const LONGEST_NAME = 80

interface Ending {
  line: string
  note: string
  icon: LucideIcon
  tone: Tone
  canAskAgain?: boolean
}

/**
 * One approval in the chat, decided where it is read (APR-13, APR-14): a
 * question, the thing itself, and a button that says what it does. After
 * the answer it is one line that says what really came of it, and opens.
 */
export default function ApprovalCard({
  card,
  onAskAgain,
}: {
  card: ApprovalCardData
  /** Puts a request in the message box. The user sends it. */
  onAskAgain?: (text: string) => void
}) {
  const { t, locale } = useTranslation()
  const [isEditing, setIsEditing] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const [now] = useState(() => Date.now())
  const titleId = useId()
  const previewId = useId()

  const kind = approvalKind(card.actionType)
  const fields = fieldsOf(card)
  const { preview, outcome, decidedAt, decidedVia, decidedChannel, canWithdraw, expiresAt } =
    card.approval ?? {}
  const text = (key: string, values?: Record<string, string>) =>
    t(`conversations.chats.approval.${key}`, values)

  const to = fields.to ?? fields.emailAddress ?? card.recipient ?? undefined
  const name = fields.summary ?? preview?.subject?.title ?? undefined
  /** The sentence that names the thing when there is one, or names who gets it. */
  const say = (part: string) => {
    const key = `kinds.${kind.name}.${part}`
    const withValue = (suffix: string, value?: string) => {
      const full = `${key}${suffix}`
      if (!value || value.length > LONGEST_NAME) return null
      const said = text(full, { value: isolate(value) })
      return said.endsWith(full) ? null : said
    }
    return withValue('Named', name && fileNameInOrder(name)) ?? withValue('To', to) ?? text(key)
  }

  const isExpired =
    card.status === 'expired' ||
    (card.status === 'pending' && Boolean(expiresAt) && Date.parse(expiresAt!) <= now)
  const isPending = card.status === 'pending' && !isExpired
  const time = decidedAt
    ? formatDate(decidedAt, locale, {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : ''

  const decided = (verb: 'approved' | 'rejected' | 'withdrawn') => {
    if (decidedVia === 'channel' && decidedChannel) {
      const channel = text(`channels.${decidedChannel}`)
      return text(`${verb}From`, {
        channel: channel.endsWith(`channels.${decidedChannel}`) ? decidedChannel : channel,
        time,
      })
    }
    return text(verb, { time })
  }

  const ending = (): Ending => {
    if (isExpired) {
      return {
        line: say('notDone'),
        note: text('expired'),
        icon: Clock,
        tone: 'muted',
        canAskAgain: true,
      }
    }
    if (card.status === 'edited') {
      return { line: text('edited'), note: text('editedNote'), icon: Pencil, tone: 'muted' }
    }
    if (card.status === 'rejected') {
      return { line: say('notDone'), note: decided('rejected'), icon: X, tone: 'muted' }
    }
    if (card.status === 'withdrawn' && !outcome) {
      return { line: say('notDone'), note: decided('withdrawn'), icon: X, tone: 'muted' }
    }
    const note = card.status === 'withdrawn' ? text('tooLate') : decided('approved')
    switch (outcome) {
      case 'working':
        return {
          line: say('working'),
          note: canWithdraw ? text('canWithdraw') : note,
          icon: LoaderCircle,
          tone: 'brand',
        }
      case 'failed':
        return {
          line: say('notDone'),
          note: text('failed'),
          icon: TriangleAlert,
          tone: 'destructive',
          canAskAgain: true,
        }
      case 'unknown':
        return {
          line: text('unknown'),
          note: text('unknownNote'),
          icon: CircleAlert,
          tone: 'warning',
        }
      case 'not_done':
        return { line: say('notDone'), note, icon: X, tone: 'muted', canAskAgain: true }
      case 'done':
        return { line: say('done'), note, icon: Check, tone: 'success' }
      default:
        return {
          line: kind.shape === 'message' ? say('done') : text('accepted'),
          note,
          icon: Check,
          tone: 'success',
        }
    }
  }

  const Icon = kind.icon
  const tone: Tone = kind.tone ?? 'brand'
  const actionName = () => {
    const key = `common.assistant.approvals.actions.${card.actionType}`
    return t(key) === key ? (card.actionType ?? '') : t(key)
  }
  const where =
    kind.shape === 'other'
      ? actionName()
      : [kind.service, preview?.account ?? (kind.service ? card.targetAccount : null)]
          .filter(Boolean)
          .join(' · ')
  const canUndo = kind.undoable || card.approval?.reversible === true
  const undoNote = () =>
    kind.shape === 'other' ? text(canUndo ? 'undoable' : 'notUndoable') : say('note')
  const overlaps = preview?.overlaps ?? []

  const shell = (children: React.ReactNode) => (
    <article
      data-slot="chat-card"
      data-card-type="approval"
      aria-labelledby={titleId}
      className="@container w-full max-w-xl"
    >
      <div className="bg-card border-border shadow-elevation-2 overflow-hidden rounded-2xl border">
        {children}
      </div>
    </article>
  )

  if (!isPending) {
    const end = ending()
    const EndIcon = end.icon
    return shell(
      <>
        <div className="flex items-center gap-2 pe-3">
          <button
            type="button"
            onClick={() => setIsOpen((open) => !open)}
            aria-expanded={isOpen}
            aria-controls={previewId}
            className="focus-visible:ring-ring flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-2xl py-2.5 ps-4 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset"
          >
            <span
              className={cn(
                'grid size-8 shrink-0 place-items-center rounded-pill',
                TILES[end.tone]
              )}
            >
              <EndIcon
                aria-hidden="true"
                className={cn(
                  'size-4',
                  outcome === 'working' && 'animate-spin motion-reduce:animate-none'
                )}
              />
            </span>
            <span role="status" className="min-w-0 flex-1">
              <span id={titleId} className="block text-sm font-medium break-words">
                {end.line}
              </span>
              <span className="text-muted-foreground block text-xs break-words">{end.note}</span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'text-muted-foreground size-4 shrink-0 transition-transform motion-reduce:transition-none',
                isOpen && 'rotate-180'
              )}
            />
          </button>
          {canWithdraw && card.id ? (
            <Form
              route="approvals.withdraw"
              routeParams={{ id: card.id }}
              method="post"
              options={{ preserveScroll: true }}
            >
              {({ processing }) => (
                <Button type="submit" size="sm" variant="secondary" disabled={processing}>
                  {text('withdraw')}
                </Button>
              )}
            </Form>
          ) : null}
        </div>
        <div id={previewId} hidden={!isOpen} className="pb-4">
          <ApprovalPreview card={card} />
        </div>
        {end.canAskAgain && onAskAgain ? (
          <div className="px-4 pb-4">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => onAskAgain(withoutMarks(say('again')))}
            >
              {text(isExpired ? 'askAgain' : 'tryAgain')}
            </Button>
          </div>
        ) : null}
      </>
    )
  }

  return shell(
    <>
      <header className="flex items-start gap-3 px-4 pt-4 pb-3.5">
        <span className={cn('grid size-11 shrink-0 place-items-center rounded-lg', TILES[tone])}>
          <Icon aria-hidden="true" className="size-5.5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="text-base leading-snug font-semibold break-words">
            {say('title')}
          </h3>
          {where ? <p className="text-muted-foreground text-xs break-words">{where}</p> : null}
        </div>
      </header>

      {isEditing ? (
        <ApprovalEdit card={card} onClose={() => setIsEditing(false)} />
      ) : (
        <>
          <ApprovalPreview card={card} />
          <div className="text-muted-foreground flex flex-col gap-1 px-4.5 pt-3 text-xs">
            {overlaps.length > 0 ? (
              <p className="text-warning flex items-start gap-2">
                <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>
                  {text('overlaps', {
                    events: new Intl.ListFormat(locale).format(
                      overlaps.map(({ title }) => `«${isolate(title ?? text('untitled'))}»`)
                    ),
                  })}
                </span>
              </p>
            ) : null}
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {canUndo ? (
                <Undo2 aria-hidden="true" className="size-4 shrink-0" />
              ) : (
                <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
              )}
              <span className={cn('min-w-48 flex-1', tone === 'destructive' && 'text-destructive')}>
                {undoNote()}
              </span>
              {expiresAt ? (
                <span>{text('expires', { time: formatTimeUntil(expiresAt, now, locale) })}</span>
              ) : null}
            </p>
          </div>
          <Form
            route="approvals.decide"
            routeParams={{ id: card.id! }}
            method="post"
            options={{ preserveScroll: true }}
          >
            {({ processing }) => (
              <div className="flex flex-wrap gap-2 px-4 pt-3.5 pb-4">
                <Button
                  type="submit"
                  name="decision"
                  value="approve"
                  variant={tone === 'brand' ? 'default' : (tone as 'destructive' | 'strong')}
                  disabled={processing}
                  className="flex-1 @max-md:basis-full"
                >
                  {say('go')}
                </Button>
                {card.details?.some((detail) => detail.editable) ? (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={processing}
                    onClick={() => setIsEditing(true)}
                    className="@max-md:flex-1"
                  >
                    {t('conversations.chats.card.approvalEdit')}
                  </Button>
                ) : null}
                <Button
                  type="submit"
                  variant="ghost"
                  name="decision"
                  value="reject"
                  disabled={processing}
                  className="@max-md:flex-1"
                >
                  {t('conversations.chats.card.approvalReject')}
                </Button>
              </div>
            )}
          </Form>
        </>
      )}
    </>
  )
}
