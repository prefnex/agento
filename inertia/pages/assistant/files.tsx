import { useEffect, useRef, useState } from 'react'
import { Head, router, usePage } from '@inertiajs/react'
import { Link } from '@adonisjs/inertia/react'
import { ChevronLeft } from 'lucide-react'
import type { Data } from '@generated/data'
import {
  ASSISTANT_FILES,
  FileShape,
  OpenHead,
  fileName,
} from '~/components/assistant/assistant_files'
import type { AssistantFile } from '~/components/assistant/assistant_files'
import DocumentFile from '~/components/assistant/document_file'
import MemoryFile from '~/components/assistant/memory_file'
import type { MemoryItem } from '~/components/assistant/memory_lines'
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
import { subscribeLiveEvents } from '~/hooks/use_live_updates'
import { useTranslation } from '~/hooks/use_translation'
import { isolate } from '~/lib/i18n'
import AppLayout from '~/layouts/app'
import { cn } from '~/lib/utils'
import type { InertiaProps } from '~/types'

type PageProps = InertiaProps<
  {
    file: AssistantFile
    memories: MemoryItem[]
    derivedByMemoryId: Record<string, MemoryItem[]>
  } & Data.Personalization.AssistantDocuments &
    Data.Personalization.AssistantDocumentVersions
>

/** What changes when the assistant learns something or edits himself. */
const LIVE_PROPS = ['documents', 'versions', 'memories', 'derivedByMemoryId']

/** Asks before a visit that would lose what the user wrote. */
function LeaveGuard({ isDirty }: { isDirty: boolean }) {
  const { t } = useTranslation()
  const [leavingTo, setLeavingTo] = useState<string | null>(null)
  const isAllowed = useRef(false)

  useEffect(() => {
    if (!isDirty) return
    const offBefore = router.on('before', ({ detail: { visit } }) => {
      const isLeaving = visit.method === 'get' && !visit.async && visit.only.length === 0
      if (!isLeaving || isAllowed.current) return
      setLeavingTo(visit.url.href)
      return false
    })
    const onUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', onUnload)
    return () => {
      offBefore()
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [isDirty])

  return (
    <AlertDialog open={leavingTo !== null} onOpenChange={(open) => !open && setLeavingTo(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('assistant.files.leave.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('assistant.files.leave.description')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('assistant.files.leave.stay')}</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={() => {
              const to = leavingTo
              if (!to) return
              setLeavingTo(null)
              isAllowed.current = true
              router.visit(to, {
                onFinish: () => {
                  isAllowed.current = false
                },
              })
            }}
          >
            {t('assistant.files.leave.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** SOUL, STYLE and MEMORY, seen inside the assistant's head and edited on one sheet (ACC-45, MEM-10). */
export default function AssistantFiles({
  file,
  documents,
  versions,
  canEdit,
  maxLength,
  memories,
  derivedByMemoryId,
}: PageProps) {
  const { t } = useTranslation()
  const assistant = usePage().props.assistantSummary
  const name = isolate(assistant?.name ?? '')
  const [isDirty, setIsDirty] = useState(false)
  const document = documents.find(({ kind }) => kind === file)

  useEffect(
    () =>
      subscribeLiveEvents(({ type }) => {
        if (type === 'assistant.changed' || type === 'account.changed') {
          router.reload({ only: LIVE_PROPS })
        }
      }),
    []
  )

  const tabs = (
    <nav aria-label={t('assistant.files.tabs', { name })} className="grid grid-cols-3 gap-1.5 p-2">
      {ASSISTANT_FILES.map((other) => (
        <Link
          key={other}
          route="assistant.files.show"
          routeParams={{ file: other }}
          preserveState
          preserveScroll
          aria-current={other === file ? 'page' : undefined}
          data-mind={other}
          className={cn(
            'focus-visible:ring-ring flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-center transition-colors outline-none focus-visible:ring-2 @3xl:flex-row @3xl:justify-start @3xl:gap-3 @3xl:px-4 @3xl:text-start',
            other === file ? 'bg-mind-soft' : 'hover:bg-muted'
          )}
        >
          <FileShape
            file={other}
            className={cn('size-7', other === file ? 'text-mind' : 'text-muted-foreground')}
          />
          <span className="min-w-0">
            <span className="block text-sm font-semibold tracking-wider">
              <bdi>{fileName(other)}</bdi>
            </span>
            <span className="text-muted-foreground block text-xs">
              {t(`assistant.files.${other}.hint`)}
            </span>
          </span>
        </Link>
      ))}
    </nav>
  )

  return (
    <>
      <Head title={t('assistant.files.title', { name })} />
      <div className="@container mx-auto w-full max-w-6xl">
        <div className="grid gap-x-8 @4xl:grid-cols-[minmax(0,1fr)_18rem]">
          <header className="grid min-h-11 grid-cols-[1fr_auto_1fr] items-center">
            <Link
              route="chats.index"
              className="focus-visible:ring-ring flex min-h-11 items-center gap-2 justify-self-start rounded-md text-sm outline-none hover:underline focus-visible:ring-2"
            >
              <ChevronLeft aria-hidden="true" className="size-5 rtl:rotate-180" />
              {t('assistant.files.back')}
            </Link>
            <h1 dir="auto" className="font-semibold">
              {t('assistant.files.title', { name })}
            </h1>
          </header>

          <div
            className="col-start-1 flex h-[186px] justify-center overflow-hidden"
            aria-hidden="true"
          >
            {assistant ? (
              <OpenHead
                avatarPreset={assistant.avatarPreset}
                size={256}
                open={file}
                renderFile={(other, shape) => (
                  <Link
                    route="assistant.files.show"
                    routeParams={{ file: other }}
                    preserveState
                    preserveScroll
                    tabIndex={-1}
                  >
                    {shape}
                  </Link>
                )}
              />
            ) : null}
          </div>

          {document ? (
            <DocumentFile
              key={file}
              tabs={tabs}
              assistantName={name}
              document={document}
              versions={versions}
              canEdit={canEdit}
              maxLength={maxLength}
              onDirty={setIsDirty}
            />
          ) : (
            <MemoryFile
              key={file}
              tabs={tabs}
              assistantName={name}
              memories={memories}
              derivedByMemoryId={derivedByMemoryId}
              onDirty={setIsDirty}
            />
          )}
        </div>
      </div>
      <LeaveGuard isDirty={isDirty} />
    </>
  )
}

AssistantFiles.layout = [AppLayout]
