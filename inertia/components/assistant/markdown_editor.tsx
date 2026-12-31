import { useEffect, useRef, type ReactNode } from 'react'
import { Bold, Heading, Italic, List, type LucideProps } from 'lucide-react'
import { useTranslation } from '~/hooks/use_translation'
import { toggleBlockKind } from '~/lib/block_kind'
import type { LineChange } from '~/lib/line_changes'
import { buildDocument, parseBlock, parseInline, readDocument } from '~/lib/markdown_document'
import { cn } from '~/lib/utils'

/** The look of a document, for the editor and for an older version of it. */
const PAGE = cn(
  'text-foreground text-base leading-loose sm:text-lg sm:leading-loose',
  '[&_h1]:mt-8 [&_h1]:mb-1 [&_h1]:text-2xl [&_h1]:leading-normal [&_h1]:font-semibold',
  '[&_h2]:mt-8 [&_h2]:mb-1 [&_h2]:text-xl [&_h2]:leading-normal [&_h2]:font-semibold sm:[&_h2]:text-2xl',
  '[&_h3]:mt-6 [&_h3]:mb-1 [&_h3]:text-lg [&_h3]:leading-normal [&_h3]:font-semibold',
  '[&_p]:mb-3 [&_p]:whitespace-pre-wrap [&_strong]:font-semibold [&_b]:font-semibold',
  '[&_ul]:mb-3 [&_ul]:list-disc [&_ul]:ps-6 [&_li]:ps-1 [&_li]:marker:text-brand',
  '[&>:first-child]:mt-0'
)
const MARKED = 'bg-brand-soft box-decoration-clone rounded-md px-2 py-0.5'

export function MarkdownEditor({
  value,
  onChange,
  marked,
  label,
  readOnly,
}: {
  value: string
  onChange: (markdown: string) => void
  /** Lines to highlight: what the assistant wrote. */
  marked: ReadonlySet<string>
  label: string
  readOnly: boolean
}) {
  const root = useRef<HTMLDivElement | null>(null)
  /** What the page says now. Another value came from outside, and is drawn again. */
  const written = useRef<string | null>(null)

  useEffect(() => {
    const page = root.current
    if (!page) return
    if (value !== written.current) {
      page.replaceChildren(buildDocument(value))
      written.current = value
    }
    for (const block of page.querySelectorAll<HTMLElement>('h1, h2, h3, p, li')) {
      block.toggleAttribute('data-marked', marked.has(readDocument(block)))
    }
  }, [value, marked])

  return (
    <div
      ref={root}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-readonly={readOnly}
      aria-label={label}
      tabIndex={0}
      dir="auto"
      spellCheck
      className={cn(
        PAGE,
        'min-h-64 outline-none',
        '[&_[data-marked]]:bg-brand-soft [&_[data-marked]]:w-fit [&_[data-marked]]:rounded-md [&_[data-marked]]:px-2'
      )}
      onFocus={() => document.execCommand('defaultParagraphSeparator', false, 'p')}
      onInput={({ currentTarget }) => {
        written.current = readDocument(currentTarget)
        onChange(written.current)
      }}
      onPaste={(event) => {
        event.preventDefault()
        document.execCommand('insertText', false, event.clipboardData.getData('text/plain'))
      }}
      onDrop={(event) => event.preventDefault()}
    />
  )
}

/** The letter H means nothing in Arabic. */
const ARABIC_HEADING = 'ع'

function HeadingIcon(props: LucideProps) {
  const { locale } = useTranslation()
  return locale === 'ar' ? (
    <span aria-hidden="true" className="text-lg leading-none">
      {ARABIC_HEADING}
    </span>
  ) : (
    <Heading {...props} />
  )
}

const TOOLS = [
  { name: 'heading', Icon: HeadingIcon, run: () => toggleBlockKind('h2') },
  { name: 'bold', Icon: Bold, run: () => document.execCommand('bold') },
  { name: 'italic', Icon: Italic, run: () => document.execCommand('italic') },
  { name: 'list', Icon: List, run: () => toggleBlockKind('li') },
] as const

export function EditorTools() {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={t('assistant.files.tools.label')} className="flex">
      {TOOLS.map(({ name, Icon, run }) => (
        <button
          key={name}
          type="button"
          aria-label={t(`assistant.files.tools.${name}`)}
          title={t(`assistant.files.tools.${name}`)}
          // The text keeps its selection.
          onMouseDown={(event) => event.preventDefault()}
          onClick={run}
          className="hover:bg-muted focus-visible:ring-ring flex size-11 items-center justify-center rounded-pill outline-none focus-visible:ring-2"
        >
          <Icon aria-hidden="true" className="size-4.5" />
        </button>
      ))}
    </div>
  )
}

function Inline({ text }: { text: string }) {
  return parseInline(text).map((part, index) => {
    const Weight = part.isBold ? 'strong' : 'span'
    const Slant = part.isItalic ? 'em' : 'span'
    // The parts of one line never change places.
    return (
      <Weight key={index}>
        <Slant>{part.text}</Slant>
      </Weight>
    )
  })
}

/** An older version: what would come back is highlighted, what would go is crossed out. */
export function MarkdownChanges({ changes }: { changes: LineChange[] }) {
  const parts: ReactNode[] = []
  let items: ReactNode[] = []
  const endList = () => {
    if (items.length > 0) {
      parts.push(<ul key={`list-${parts.length}`}>{items}</ul>)
      items = []
    }
  }
  for (const [index, { line, change }] of changes.entries()) {
    const { kind: Tag, text } = parseBlock(line)
    const body = <Inline text={text} />
    const block = (
      <Tag key={index}>
        {change === 'removed' ? (
          <del className="text-muted-foreground">{body}</del>
        ) : change === 'added' ? (
          <ins className={cn(MARKED, 'no-underline')}>{body}</ins>
        ) : (
          body
        )}
      </Tag>
    )
    if (Tag === 'li') {
      items.push(block)
    } else {
      endList()
      parts.push(block)
    }
  }
  endList()
  return (
    <div dir="auto" className={PAGE}>
      {parts}
    </div>
  )
}
