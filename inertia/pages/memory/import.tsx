import { useState } from 'react'
import { Head, router } from '@inertiajs/react'
import { ArrowLeft, Check, Copy } from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Checkbox } from '~/components/ui/checkbox'
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type ImportData = Data.Memory.MemoryImport

type PageProps = InertiaProps<{
  maxChars: number
  import: ImportData | null
}>

const TYPE_ORDER = ['preference', 'fact', 'commitment', 'person'] as const

/**
 * Memory import from another AI (K045, MEM-09): step 1 shows the
 * copyable prompt for the other AI, step 2 pastes its answer back
 * (classified server-side in-memory — the raw text is never echoed
 * here), step 3 reviews the typed candidates. Ordinary candidates
 * start selected; SENSITIVE candidates start UNSELECTED (MEM-04):
 * the user ticks them only as the explicit consent to save them.
 * Confirming saves exactly the ticked items and reports the count.
 */
export default function MemoryImport({ maxChars, import: memoryImport }: PageProps) {
  const { t } = useTranslation()
  const [paste, setPaste] = useState('')
  const [copied, setCopied] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(() => new Set())

  // K045-R3: (re)derive the default selection whenever a DIFFERENT
  // import arrives in props — ordinary candidates selected, sensitive
  // ones NOT (MEM-04). Keyed by import id and adjusted during render
  // (the React-endorsed alternative to an effect): the POST→redirect
  // review visit (preserveState reuses this mounted component with
  // fresh props) re-derives exactly like a fresh GET, instead of
  // carrying the empty selection the paste step mounted with.
  const importId = memoryImport?.id ?? null
  const [derivedForImportId, setDerivedForImportId] = useState<string | null>(null)
  if (derivedForImportId !== importId) {
    setDerivedForImportId(importId)
    setSelected(
      new Set(
        (memoryImport?.candidates ?? [])
          .filter((candidate) => !candidate.sensitive)
          .map((candidate) => candidate.index)
      )
    )
  }

  const prompt = t('memory.import.step1.prompt')

  const copyPrompt = async () => {
    await navigator.clipboard.writeText(prompt)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }

  const toggle = (index: number, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current)
      if (checked) {
        next.add(index)
      } else {
        next.delete(index)
      }
      return next
    })
  }

  const isReview = memoryImport !== null

  return (
    <>
      <Head title={t('memory.import.title')} />
      <div className="flex flex-col gap-2">
        <PageHeader title={t('memory.import.title')} />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => router.get('/memory')}
        >
          <ArrowLeft aria-hidden="true" className="size-4 rtl:-scale-x-100" />
          {t('memory.import.back')}
        </Button>
      </div>

      {isReview ? (
        <div className="flex flex-col gap-3">
          <div>
            <h2 className="font-medium">{t('memory.import.step3.title')}</h2>
            <p className="text-sm text-muted-foreground">{t('memory.import.step3.description')}</p>
            <p className="text-sm text-muted-foreground">
              {t('memory.import.step3.sensitiveNote')}
            </p>
          </div>

          {TYPE_ORDER.map((type) => {
            const items = memoryImport.candidates.filter((candidate) => candidate.type === type)
            if (items.length === 0) {
              return null
            }
            return (
              <div key={type} className="flex flex-col gap-1.5">
                <h3 className="text-sm font-medium">{t(`memory.types.${type}`)}</h3>
                <GroupedList>
                  {items.map((candidate) => (
                    <GroupedListRow key={candidate.index}>
                      <Checkbox
                        checked={selected.has(candidate.index)}
                        onCheckedChange={(checked) => toggle(candidate.index, checked === true)}
                        aria-label={candidate.content}
                      />
                      <span dir="auto" className="min-w-0 flex-1 text-sm">
                        {candidate.content}
                      </span>
                      {candidate.sensitive ? (
                        <Badge variant="warning">{t('memory.import.step3.sensitive')}</Badge>
                      ) : null}
                    </GroupedListRow>
                  ))}
                </GroupedList>
              </div>
            )
          })}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={selected.size === 0}
              onClick={() =>
                router.post(`/memory/import/${memoryImport.id}/select`, {
                  indexes: [...selected].sort((a, b) => a - b),
                })
              }
            >
              {t('memory.import.step3.save')} ({selected.size}{' '}
              {t('memory.import.step3.selectedCount')})
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => router.delete(`/memory/import/${memoryImport.id}`)}
            >
              {t('memory.import.step3.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <section className="flex flex-col gap-2">
            <h2 className="font-medium">{t('memory.import.step1.title')}</h2>
            <p className="text-sm text-muted-foreground">{t('memory.import.step1.description')}</p>
            <Card>
              <p dir="auto" className="text-sm whitespace-pre-wrap">
                {prompt}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={copyPrompt}
              >
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? t('memory.import.step1.copied') : t('memory.import.step1.copy')}
              </Button>
            </Card>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="font-medium">{t('memory.import.step2.title')}</h2>
            <label htmlFor="import-paste" className="text-sm text-muted-foreground">
              {t('memory.import.step2.label')}
            </label>
            <Textarea
              id="import-paste"
              dir="auto"
              value={paste}
              onChange={(event) => setPaste(event.target.value)}
              placeholder={t('memory.import.step2.placeholder')}
              maxLength={maxChars}
              rows={8}
            />
            <p className="text-xs text-muted-foreground">{t('memory.import.step2.note')}</p>
            <Button
              type="button"
              className="self-start"
              disabled={paste.trim().length === 0}
              onClick={() => router.post('/memory/import', { rawText: paste })}
            >
              {t('memory.import.step2.submit')}
            </Button>
          </section>
        </div>
      )}
    </>
  )
}

MemoryImport.layout = [AppLayout]
