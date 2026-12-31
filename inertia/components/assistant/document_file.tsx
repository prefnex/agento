import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { router } from '@inertiajs/react'
import {
  DocumentVersions,
  type AssistantDocument,
  type DocumentVersion,
} from '~/components/assistant/document_versions'
import { fileName } from '~/components/assistant/assistant_files'
import FileSheet from '~/components/assistant/file_sheet'
import {
  EditorTools,
  MarkdownChanges,
  MarkdownEditor,
} from '~/components/assistant/markdown_editor'
import { Button } from '~/components/ui/button'
import { urlFor } from '~/client'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate, formatNumber } from '~/lib/format'
import { lineChanges } from '~/lib/line_changes'
import { blocksToMarkdown, parseBlocks } from '~/lib/markdown_document'
import { cn } from '~/lib/utils'

const NOTHING_MARKED: ReadonlySet<string> = new Set()

/** SOUL or STYLE: the page itself, and how it came to be (ACC-45, ACC-46). */
export default function DocumentFile({
  tabs,
  assistantName,
  document,
  versions,
  canEdit,
  maxLength,
  onDirty,
}: {
  tabs: ReactNode
  assistantName: string
  document: AssistantDocument
  versions: DocumentVersion[]
  canEdit: boolean
  maxLength: number
  onDirty: (isDirty: boolean) => void
}) {
  const { t, locale } = useTranslation()
  const [draft, setDraft] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [hasFailed, setHasFailed] = useState(false)

  /** As the editor writes it, so an untouched page is not an edit. */
  const saved = useMemo(() => blocksToMarkdown(parseBlocks(document.content)), [document.content])
  const text = draft ?? saved
  const isDirty = text !== saved
  const open = versions.find(({ id }) => id === openId)

  useEffect(() => {
    onDirty(isDirty)
    return () => onDirty(false)
  }, [isDirty, onDirty])

  const [previous] = versions
  const learned = useMemo(() => {
    if (document.author !== 'assistant' || !previous) return NOTHING_MARKED
    const before = blocksToMarkdown(parseBlocks(previous.content))
    return new Set(
      lineChanges(before, saved)
        .filter(({ change }) => change === 'added')
        .map(({ line }) => line)
    )
  }, [document.author, previous, saved])

  const visit = {
    preserveScroll: true,
    preserveState: true,
    onStart: () => {
      setIsSaving(true)
      setHasFailed(false)
    },
    onError: () => setHasFailed(true),
    onFinish: () => setIsSaving(false),
  }
  const save = () =>
    router.put(
      urlFor('assistant.files.update', { kind: document.kind }),
      { content: text },
      // What was written while it was being saved stays a draft.
      { ...visit, onSuccess: () => setDraft((now) => (now === text ? null : now)) }
    )
  const restore = (id: string) =>
    router.post(
      urlFor('assistant.files.restore', { kind: document.kind, id }),
      {},
      { ...visit, onSuccess: () => setOpenId(null) }
    )

  const bar = open ? (
    <>
      <Button variant="ghost" onClick={() => setOpenId(null)}>
        {t('assistant.files.versions.close')}
      </Button>
      {canEdit ? (
        <Button disabled={isSaving} onClick={() => restore(open.id)}>
          {t('assistant.files.versions.restore')}
        </Button>
      ) : null}
    </>
  ) : canEdit ? (
    <>
      <EditorTools />
      <span
        className={cn(
          'text-muted-foreground px-3 text-xs tabular-nums',
          text.length > maxLength ? 'text-destructive' : 'hidden @3xl:inline'
        )}
      >
        {t('assistant.files.count', {
          count: formatNumber(text.length, locale),
          max: formatNumber(maxLength, locale),
        })}
      </span>
      {isDirty ? (
        <Button variant="ghost" className="px-3" disabled={isSaving} onClick={() => setDraft(null)}>
          {t('assistant.files.undo')}
        </Button>
      ) : null}
      <Button
        disabled={!isDirty || isSaving || !text.trim() || text.length > maxLength}
        onClick={save}
      >
        {t(isDirty ? 'assistant.files.save' : 'assistant.files.saved')}
      </Button>
    </>
  ) : (
    <span className="px-4 py-2 text-sm">{t('assistant.files.locked')}</span>
  )

  return (
    <FileSheet
      tabs={tabs}
      note={
        open
          ? t('assistant.files.versions.note')
          : t(`assistant.files.${document.kind}.note`, { name: assistantName })
      }
      bar={bar}
      aside={
        <DocumentVersions
          document={document}
          versions={versions}
          openId={openId}
          onOpen={setOpenId}
          assistantName={assistantName}
          disabled={isDirty}
        />
      }
    >
      {open ? (
        <MarkdownChanges
          changes={lineChanges(saved, blocksToMarkdown(parseBlocks(open.content)))}
        />
      ) : (
        <MarkdownEditor
          value={text}
          onChange={setDraft}
          marked={learned}
          label={t('assistant.files.text', { file: fileName(document.kind) })}
          readOnly={!canEdit}
        />
      )}
      {!open && learned.size > 0 && document.updatedAt ? (
        <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-sm">
          {t('assistant.files.learned', {
            name: assistantName,
            date: formatDate(document.updatedAt, locale, { day: 'numeric', month: 'long' }),
          })}
          {canEdit && !isDirty ? (
            <Button
              variant="link"
              className="px-1"
              disabled={isSaving}
              onClick={() => restore(previous.id)}
            >
              {t('assistant.files.undo')}
            </Button>
          ) : null}
        </p>
      ) : null}
      {hasFailed ? (
        <p role="alert" className="text-destructive text-sm">
          {t('assistant.files.failed')}
        </p>
      ) : null}
    </FileSheet>
  )
}
