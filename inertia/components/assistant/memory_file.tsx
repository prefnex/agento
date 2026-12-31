import { useEffect, useState, type ReactNode } from 'react'
import { router } from '@inertiajs/react'
import FileSheet from '~/components/assistant/file_sheet'
import {
  MEMORY_GROUPS,
  MemoryLines,
  NO_EDITS,
  type MemoryItem,
} from '~/components/assistant/memory_lines'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert_dialog'
import { Button } from '~/components/ui/button'
import { urlFor } from '~/client'
import { useTranslation } from '~/hooks/use_translation'
import { formatNumber } from '~/lib/format'

/** MEMORY: every saved memory as a line, saved together (MEM-10). */
export default function MemoryFile({
  tabs,
  assistantName,
  memories,
  derivedByMemoryId,
  onDirty,
}: {
  tabs: ReactNode
  assistantName: string
  memories: MemoryItem[]
  derivedByMemoryId: Record<string, MemoryItem[]>
  onDirty: (isDirty: boolean) => void
}) {
  const { t, locale } = useTranslation()
  const [edits, setEdits] = useState(NO_EDITS)
  const [isConfirming, setIsConfirming] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [hasFailed, setHasFailed] = useState(false)

  const ids = new Set(memories.map(({ id }) => id))
  const changes = {
    added: edits.added
      .map(({ type, content }) => ({ type, content: content.trim() }))
      .filter(({ content }) => content),
    changed: Object.entries(edits.changed)
      .map(([id, content]) => ({ id, content: content.trim() }))
      .filter(({ id, content }) => content && ids.has(id)),
    removed: edits.removed.filter((id) => ids.has(id)),
  }
  const isDirty = Object.values(changes).some((list) => list.length > 0)

  // Forgetting a memory forgets what was learned with it (FGT-05).
  const forgotten = memories.filter(({ id }) => changes.removed.includes(id))
  const chosen = new Set(changes.removed)
  const derived = new Map(
    forgotten
      .flatMap(({ id }) => derivedByMemoryId[id] ?? [])
      .filter(({ id }) => !chosen.has(id))
      .map((memory) => [memory.id, memory])
  )
  const forgetCount = forgotten.length + derived.size

  useEffect(() => {
    onDirty(isDirty)
    return () => onDirty(false)
  }, [isDirty, onDirty])

  const save = () =>
    router.put(urlFor('assistant.files.updateMemory'), changes, {
      preserveScroll: true,
      preserveState: true,
      onStart: () => {
        setIsSaving(true)
        setHasFailed(false)
      },
      // What was written while it was being saved stays an edit.
      onSuccess: () => setEdits((now) => (now === edits ? NO_EDITS : now)),
      onError: () => setHasFailed(true),
      onFinish: () => {
        setIsSaving(false)
        setIsConfirming(false)
      },
    })

  return (
    <>
      <FileSheet
        tabs={tabs}
        note={t('assistant.files.memory.note', { name: assistantName })}
        bar={
          <>
            <span aria-live="polite" className="text-muted-foreground px-4 text-sm">
              {forgetCount > 0
                ? t('assistant.files.lines.willForget', { count: forgetCount })
                : t('assistant.files.lines.total', { count: memories.length })}
            </span>
            {isDirty ? (
              <Button
                variant="ghost"
                className="px-3"
                disabled={isSaving}
                onClick={() => setEdits(NO_EDITS)}
              >
                {t('assistant.files.undo')}
              </Button>
            ) : null}
            <Button
              disabled={!isDirty || isSaving}
              onClick={() => (forgetCount > 0 ? setIsConfirming(true) : save())}
            >
              {t(isDirty ? 'assistant.files.save' : 'assistant.files.saved')}
            </Button>
          </>
        }
        aside={
          <section className="flex flex-col gap-3">
            <h2 className="font-semibold">{t('assistant.files.lines.now')}</h2>
            <ul>
              {MEMORY_GROUPS.map((type) => (
                <li key={type} className="border-border border-b">
                  <button
                    type="button"
                    onClick={() =>
                      document.getElementById(`memory-${type}`)?.scrollIntoView({
                        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
                          ? 'auto'
                          : 'smooth',
                      })
                    }
                    className="hover:bg-muted focus-visible:ring-ring flex min-h-12 w-full items-center justify-between rounded-md px-1 text-start text-sm outline-none focus-visible:ring-2"
                  >
                    {t(`assistant.files.lines.${type}`)}
                    <span className="text-brand text-xl font-semibold tabular-nums">
                      {formatNumber(
                        memories.filter((memory) => memory.type === type).length,
                        locale
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {t('assistant.files.lines.safe', { name: assistantName })}
            </p>
          </section>
        }
      >
        <MemoryLines memories={memories} edits={edits} onEdit={setEdits} />
        {hasFailed ? (
          <p role="alert" className="text-destructive text-sm">
            {t('assistant.files.failed')}
          </p>
        ) : null}
      </FileSheet>

      <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('assistant.files.forget.title', { name: assistantName, count: forgetCount })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('assistant.files.forget.description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="my-2 flex max-h-60 list-disc flex-col gap-2 overflow-y-auto ps-5 text-sm">
            {forgotten.map(({ id, content }) => (
              <li key={id} dir="auto">
                {content}
              </li>
            ))}
            {[...derived.values()].map(({ id, content }) => (
              <li key={id} dir="auto">
                {content}
                <span className="text-muted-foreground block text-xs">
                  {t('assistant.files.forget.derived')}
                </span>
              </li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('assistant.files.forget.cancel')}</AlertDialogCancel>
            <Button variant="destructive" disabled={isSaving} onClick={save}>
              {t('assistant.files.forget.confirm', { count: forgetCount })}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
