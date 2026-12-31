import { useState, type KeyboardEvent } from 'react'
import { Plus } from 'lucide-react'
import type { Data } from '@generated/data'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import { cn } from '~/lib/utils'

export type MemoryItem = Data.Memory.Memory
export const MEMORY_GROUPS = ['fact', 'person', 'commitment', 'preference'] as const
export type MemoryGroup = (typeof MEMORY_GROUPS)[number]

/** What the user did to the lines and did not save yet. */
export interface MemoryEdits {
  added: { key: string; type: MemoryGroup; content: string }[]
  changed: Record<string, string>
  removed: string[]
}

export const NO_EDITS: MemoryEdits = { added: [], changed: {}, removed: [] }

function without(changed: MemoryEdits['changed'], id: string): MemoryEdits['changed'] {
  return Object.fromEntries(Object.entries(changed).filter(([other]) => other !== id))
}

/** The user's memories as lines on a thread: write over one, add one, or have it forgotten (MEM-10). */
export function MemoryLines({
  memories,
  edits,
  onEdit,
}: {
  memories: MemoryItem[]
  edits: MemoryEdits
  onEdit: (change: (edits: MemoryEdits) => MemoryEdits) => void
}) {
  const { t, locale } = useTranslation()
  const [newestKey, setNewestKey] = useState<string | null>(null)

  const add = (type: MemoryGroup) => {
    const key = crypto.randomUUID()
    setNewestKey(key)
    onEdit((now) => ({ ...now, added: [...now.added, { key, type, content: '' }] }))
  }
  const drop = (key: string) =>
    onEdit((now) => ({ ...now, added: now.added.filter((line) => line.key !== key) }))
  const setRemoved = (id: string, isRemoved: boolean) =>
    onEdit(({ added, changed, removed }) => ({
      added,
      changed: without(changed, id),
      removed: isRemoved ? [...removed, id] : removed.filter((other) => other !== id),
    }))
  const write = ({ id, content }: MemoryItem, text: string) =>
    onEdit((now) => {
      const others = without(now.changed, id)
      return { ...now, changed: text === content ? others : { ...others, [id]: text } }
    })

  return (
    <div className="flex flex-col gap-8">
      {MEMORY_GROUPS.map((type) => (
        <section key={type} id={`memory-${type}`} className="scroll-mt-6">
          <h2 className="mb-1 text-xl font-semibold sm:text-2xl">
            {t(`assistant.files.lines.${type}`)}
          </h2>
          <ul className="before:bg-brand/25 relative before:absolute before:inset-y-5 before:start-[5px] before:w-0.5 before:rounded-full">
            {memories
              .filter((memory) => memory.type === type)
              .map((memory) => {
                const isRemoved = edits.removed.includes(memory.id)
                const text = edits.changed[memory.id] ?? memory.content
                const hint = isRemoved
                  ? t('assistant.files.lines.going')
                  : memory.id in edits.changed
                    ? t('assistant.files.lines.changed')
                    : formatDate(memory.updatedAt, locale, { day: 'numeric', month: 'long' })
                return (
                  <Line key={memory.id} isRemoved={isRemoved}>
                    {isRemoved ? (
                      <del
                        dir="auto"
                        className="text-muted-foreground min-w-0 flex-1 py-2 break-words"
                      >
                        {memory.content}
                      </del>
                    ) : (
                      <LineText
                        value={text}
                        onChange={(value) => write(memory, value)}
                        onEnter={() => add(type)}
                        // A line emptied is a line to forget.
                        onBlur={() => !text.trim() && setRemoved(memory.id, true)}
                      />
                    )}
                    <span className="text-muted-foreground hidden shrink-0 text-xs sm:block">
                      {hint}
                    </span>
                    <LineAction
                      label={t(`assistant.files.lines.${isRemoved ? 'undo' : 'forget'}`)}
                      about={memory.content}
                      onClick={() => setRemoved(memory.id, !isRemoved)}
                    />
                  </Line>
                )
              })}
            {edits.added
              .filter((line) => line.type === type)
              .map(({ key, content }) => (
                <Line key={key}>
                  <LineText
                    value={content}
                    autoFocus={key === newestKey}
                    onChange={(value) =>
                      onEdit((now) => ({
                        ...now,
                        added: now.added.map((line) =>
                          line.key === key ? { ...line, content: value } : line
                        ),
                      }))
                    }
                    onEnter={() => content.trim() && add(type)}
                    onBlur={() => !content.trim() && drop(key)}
                  />
                  <LineAction
                    label={t('assistant.files.lines.undo')}
                    about={content}
                    onClick={() => drop(key)}
                  />
                </Line>
              ))}
          </ul>
          <button
            type="button"
            onClick={() => add(type)}
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex min-h-11 items-center gap-3 rounded-md text-sm outline-none focus-visible:ring-2"
          >
            <Plus aria-hidden="true" className="size-3" />
            {t('assistant.files.lines.add')}
          </button>
        </section>
      ))}
    </div>
  )
}

function Line({ isRemoved = false, children }: { isRemoved?: boolean; children: React.ReactNode }) {
  return (
    <li className="relative flex min-h-11 items-center gap-2 ps-7 text-base sm:text-lg">
      <span
        aria-hidden="true"
        className={cn(
          'ring-card absolute top-4 start-0 size-3 rounded-full ring-4 transition-[scale] duration-300 motion-reduce:transition-none',
          isRemoved ? 'border-muted-foreground bg-card scale-85 border-2' : 'bg-brand'
        )}
      />
      {children}
    </li>
  )
}

function LineAction({
  label,
  about,
  onClick,
}: {
  label: string
  about: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label}: ${about}`}
      className="text-brand focus-visible:ring-ring min-h-11 shrink-0 rounded-md px-1.5 text-sm font-medium outline-none hover:underline focus-visible:ring-2"
    >
      {label}
    </button>
  )
}

/** One line that grows with its text: the hidden copy under it gives it its height. */
function LineText({
  value,
  onChange,
  onEnter,
  onBlur,
  autoFocus,
}: {
  value: string
  onChange: (value: string) => void
  onEnter: () => void
  onBlur: () => void
  autoFocus?: boolean
}) {
  const { t } = useTranslation()
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      onEnter()
    }
  }
  return (
    <span className="grid min-w-0 flex-1">
      <span
        aria-hidden="true"
        dir="auto"
        className="invisible col-start-1 row-start-1 py-2 break-words whitespace-pre-wrap"
      >
        {value || ' '}{' '}
      </span>
      <textarea
        rows={1}
        dir="auto"
        value={value}
        maxLength={4000}
        // Only the line the user just asked for.
        autoFocus={autoFocus}
        aria-label={t('assistant.files.lines.text')}
        placeholder={t('assistant.files.lines.placeholder')}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        className="focus-visible:bg-muted/60 placeholder:text-muted-foreground col-start-1 row-start-1 -mx-2 resize-none overflow-hidden rounded-md bg-transparent px-2 py-2 break-words outline-none"
      />
    </span>
  )
}
