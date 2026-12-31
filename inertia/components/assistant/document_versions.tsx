import type { Data } from '@generated/data'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import { lineChanges } from '~/lib/line_changes'
import { parseBlock } from '~/lib/markdown_document'
import { cn } from '~/lib/utils'

export type AssistantDocument = Data.Personalization.AssistantDocuments['documents'][number]
export type DocumentVersion = Data.Personalization.AssistantDocumentVersions['versions'][number]

interface Entry {
  /** `null` is the text in use now. */
  version: DocumentVersion | null
  content: string
  author: string
  writtenAt: string | null
}

const SMALLEST_DROP = 15
const BIGGEST_DROP = 30

/**
 * How a document came to be what it is: a drop for each version on one
 * thread, bigger where more lines changed (ACC-46).
 */
export function DocumentVersions({
  document,
  versions,
  openId,
  onOpen,
  assistantName,
  disabled,
}: {
  document: AssistantDocument
  versions: DocumentVersion[]
  openId: string | null
  onOpen: (id: string | null) => void
  assistantName: string
  /** An edit is not saved yet: an older version would hide it. */
  disabled: boolean
}) {
  const { t, locale } = useTranslation()
  const entries: Entry[] = [
    { version: null, ...document, writtenAt: document.updatedAt },
    // A version is kept when another text replaces it, so it was written when the one before it was kept.
    ...versions.map((version, index) => ({
      version,
      content: version.content,
      author: version.author,
      writtenAt: versions[index + 1]?.createdAt ?? null,
    })),
  ]

  const describe = ({ version, content, author, writtenAt }: Entry, older: Entry | undefined) => {
    const changed = older
      ? lineChanges(older.content, content).filter(({ change }) => change !== 'same')
      : []
    const line = (changed.find(({ change }) => change === 'added') ?? changed[0])?.line
    const isStart = author === 'default'
    const who = author === 'assistant' ? assistantName : t('assistant.files.versions.you')
    const when = writtenAt && formatDate(writtenAt, locale, { day: 'numeric', month: 'long' })
    return {
      size: Math.min(BIGGEST_DROP, SMALLEST_DROP + changed.length * 3),
      title: !version
        ? t('assistant.files.versions.current')
        : isStart
          ? t('assistant.files.versions.start')
          : line
            ? parseBlock(line).text.replaceAll('*', '')
            : t('assistant.files.versions.edited'),
      hint: isStart
        ? t('assistant.files.versions.startHint')
        : [who, when].filter(Boolean).join(' · '),
    }
  }

  return (
    <section aria-label={t('assistant.files.versions.title')} className="flex flex-col gap-3">
      <h2 className="font-semibold">{t('assistant.files.versions.title')}</h2>
      <ol className="relative">
        <span
          aria-hidden="true"
          className="bg-brand/25 absolute inset-y-7 start-5 w-0.5 -translate-x-1/2 rounded-full rtl:translate-x-1/2"
        />
        {entries.map((entry, index) => {
          const { size, title, hint } = describe(entry, entries[index + 1])
          const id = entry.version?.id ?? null
          const isOpen = id === openId
          return (
            <li key={id ?? 'current'}>
              <button
                type="button"
                onClick={() => onOpen(id)}
                disabled={disabled && id !== null}
                aria-current={isOpen}
                className="group focus-visible:ring-ring relative flex w-full gap-3 rounded-lg py-2.5 text-start outline-none focus-visible:ring-2 disabled:opacity-50"
              >
                <span className="flex h-7 w-10 shrink-0 items-center justify-center">
                  <svg
                    viewBox="0 0 24 24"
                    width={size}
                    height={size}
                    aria-hidden="true"
                    className={cn(
                      'ease-spring stroke-brand overflow-visible transition-[scale] duration-300 group-enabled:group-hover:scale-115 motion-reduce:transition-none',
                      isOpen ? 'fill-brand' : 'fill-background'
                    )}
                    strokeWidth="2"
                  >
                    <path d="M12 2c4.2 4.5 7 7.8 7 11.7a7 7 0 0 1-14 0C5 9.8 7.8 6.5 12 2z" />
                  </svg>
                </span>
                <span className="flex min-w-0 flex-col">
                  <span
                    dir="auto"
                    className={cn(
                      'truncate text-sm leading-relaxed',
                      isOpen ? 'font-semibold' : 'font-medium'
                    )}
                  >
                    {title}
                  </span>
                  <span className="text-muted-foreground text-xs leading-relaxed">{hint}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
      {disabled && versions.length > 0 ? (
        <p className="text-muted-foreground text-xs leading-relaxed">
          {t('assistant.files.versions.keepDraft')}
        </p>
      ) : null}
      <p className="text-muted-foreground text-xs leading-relaxed">{t('assistant.files.safety')}</p>
    </section>
  )
}
