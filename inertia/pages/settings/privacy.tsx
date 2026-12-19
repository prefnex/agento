import { useEffect, useState } from 'react'
import { router } from '@inertiajs/react'
import { Form, Link } from '@adonisjs/inertia/react'
import { Download, Loader2 } from 'lucide-react'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert_dialog'
import { Button, buttonVariants } from '~/components/ui/button'
import Segmented, { usesSegmentedPicker } from '~/components/common/segmented'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Input } from '~/components/ui/input'
import { Switch } from '~/components/ui/switch'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import { urlFor } from '~/client'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'

/**
 * Settings → Privacy & data (K047, screens §3.12): auto-save
 * switch (shared with the memory page), memory import entry,
 * retention segmented pick, vault-key row (lives in Security),
 * data-export row with pending/ready state, forget entry, and the
 * destructive erase-everything row whose typed-word dialog gates
 * the K046 everything preview (re-auth is checked server-side).
 */
export default function PrivacySettings({
  autoMemory = true,
  retentionDays = null,
  retentionOptions = [],
  retentionDefaultDays = null,
  export: exportStatus,
}: Data.Privacy.PrivacySettings) {
  const { t, locale } = useTranslation()
  const [eraseOpen, setEraseOpen] = useState(false)
  const [confirmationWord, setConfirmationWord] = useState('')
  const typedWord = t('settings.privacy.erase.word')
  const state = exportStatus?.state ?? 'idle'

  // K047: while an export builds in the worker, poll the shared
  // settings data until it flips to ready.
  useEffect(() => {
    if (state !== 'pending') {
      return
    }
    const timer = setInterval(() => {
      router.reload({ only: ['settingsData'] })
    }, 3000)
    return () => clearInterval(timer)
  }, [state])

  const retentionLabel = (value: number | null) =>
    value === null
      ? t('settings.privacy.retention.forever')
      : t('settings.privacy.retention.days', { days: value })

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageHeader title={t('settings.privacy.title')} />
        <p className="text-sm text-muted-foreground">{t('settings.privacy.description')}</p>
      </div>

      <GroupedList>
        <GroupedListRow>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium">{t('settings.privacy.autoMemory.label')}</span>
            <span className="text-sm text-muted-foreground">
              {t('settings.privacy.autoMemory.hint')}
            </span>
          </span>
          <Switch
            checked={autoMemory}
            aria-label={t('settings.privacy.autoMemory.label')}
            onCheckedChange={(checked) => {
              router.patch(
                urlFor('settings.privacy.autoMemory.update'),
                { autoMemory: checked },
                { preserveScroll: true }
              )
            }}
          />
        </GroupedListRow>

        <GroupedListRow>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-medium">{t('settings.privacy.import.label')}</span>
            <span className="text-sm text-muted-foreground">
              {t('settings.privacy.import.hint')}
            </span>
          </span>
          <Link route="memory.importShow" className="shrink-0">
            <Button type="button" variant="secondary">
              {t('settings.privacy.import.label')}
            </Button>
          </Link>
        </GroupedListRow>

        <GroupedListRow>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="font-medium" id="privacy-retention-label">
              {t('settings.privacy.retention.label')}
            </span>
            {usesSegmentedPicker(retentionOptions.length) ? (
              <Segmented
                value={retentionDays === null ? 'forever' : String(retentionDays)}
                onChange={(value) => {
                  router.patch(
                    urlFor('settings.privacy.retention.update'),
                    { retentionDays: value === 'forever' ? null : Number(value) },
                    { preserveScroll: true }
                  )
                }}
                options={retentionOptions.map((option) => ({
                  value: option === null ? 'forever' : String(option),
                  label: retentionLabel(option),
                }))}
                ariaLabel={t('settings.privacy.retention.label')}
              />
            ) : (
              <Select
                value={retentionDays === null ? 'forever' : String(retentionDays)}
                onValueChange={(value) => {
                  if (value === null) {
                    return
                  }
                  router.patch(
                    urlFor('settings.privacy.retention.update'),
                    { retentionDays: value === 'forever' ? null : Number(value) },
                    { preserveScroll: true }
                  )
                }}
                items={retentionOptions.map((option) => ({
                  value: option === null ? 'forever' : String(option),
                  label: retentionLabel(option),
                }))}
              >
                <SelectTrigger id="privacy-retention" aria-labelledby="privacy-retention-label">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {retentionOptions.map((option) => (
                    <SelectItem
                      key={option === null ? 'forever' : String(option)}
                      value={option === null ? 'forever' : String(option)}
                    >
                      {retentionLabel(option)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {retentionDefaultDays !== null ? (
              <span className="text-sm text-muted-foreground">
                {t('settings.privacy.retention.defaultHint', {
                  choice: retentionLabel(retentionDefaultDays),
                })}
              </span>
            ) : null}
          </div>
        </GroupedListRow>

        <GroupedListRow>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-medium">{t('settings.privacy.vaultKey.label')}</span>
            <span className="text-sm text-muted-foreground">
              {t('settings.privacy.vaultKey.hint')}
            </span>
          </span>
          <Link route="settings.security.show" className="shrink-0">
            <Button type="button" variant="secondary">
              {t('settings.privacy.vaultKey.action')}
            </Button>
          </Link>
        </GroupedListRow>

        <GroupedListRow>
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{t('settings.privacy.export.label')}</span>
              <span className="text-sm text-muted-foreground">
                {t('settings.privacy.export.hint')}
              </span>
              {!exportStatus?.available && state === 'idle' ? (
                <span className="text-sm text-muted-foreground">
                  {t('settings.privacy.export.unavailable')}
                </span>
              ) : state === 'pending' ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  {t('settings.privacy.export.pending')}
                  {exportStatus?.requestedAt
                    ? ` · ${t('settings.privacy.export.requestedAt', {
                        date: formatDate(exportStatus.requestedAt, locale),
                      })}`
                    : ''}
                </span>
              ) : state === 'ready' ? (
                <span className="text-sm text-muted-foreground">
                  {t('settings.privacy.export.ready')}
                </span>
              ) : null}
            </span>
            <span className="flex shrink-0 flex-col items-end gap-2">
              <Link route="vault.index" className="text-sm underline">
                {t('settings.privacy.export.vaultLink')}
              </Link>
              {state === 'ready' ? (
                <a
                  href={urlFor('settings.privacy.export.download')}
                  className={cn(buttonVariants())}
                >
                  <Download aria-hidden="true" className="size-4" />
                  {t('settings.privacy.export.download')}
                </a>
              ) : state === 'idle' && exportStatus?.available ? (
                <Form route="settings.privacy.export.request">
                  {({ processing }) => (
                    <Button type="submit" disabled={processing}>
                      {processing ? (
                        <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                      ) : null}
                      {t('settings.privacy.export.request')}
                    </Button>
                  )}
                </Form>
              ) : null}
            </span>
          </div>
        </GroupedListRow>

        <GroupedListRow>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-medium">{t('settings.privacy.forget.label')}</span>
            <span className="text-sm text-muted-foreground">
              {t('settings.privacy.forget.hint')}
            </span>
          </span>
          <Link route="memory.index" className="shrink-0">
            <Button type="button" variant="secondary">
              {t('settings.privacy.forget.label')}
            </Button>
          </Link>
        </GroupedListRow>

        <GroupedListRow>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-medium text-destructive">
              {t('settings.privacy.erase.label')}
            </span>
            <span className="text-sm text-muted-foreground">
              {t('settings.privacy.erase.hint')}
            </span>
          </span>
          <Button type="button" variant="destructive" onClick={() => setEraseOpen(true)}>
            {t('settings.privacy.erase.action')}
          </Button>
        </GroupedListRow>
      </GroupedList>

      <AlertDialog open={eraseOpen} onOpenChange={setEraseOpen}>
        <AlertDialogContent>
          <Form route="settings.privacy.eraseEverything">
            {({ processing }) => (
              <>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('settings.privacy.erase.dialogTitle')}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('settings.privacy.erase.dialogBody', { word: typedWord })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <Input
                  id="erase-confirmation-word"
                  name="confirmationWord"
                  value={confirmationWord}
                  onChange={(event) => setConfirmationWord(event.target.value)}
                  placeholder={t('settings.privacy.erase.placeholder', { word: typedWord })}
                  autoComplete="off"
                  required
                />
                <AlertDialogFooter>
                  <AlertDialogCancel type="button">
                    {t('settings.privacy.erase.cancel')}
                  </AlertDialogCancel>
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={processing || confirmationWord !== typedWord}
                  >
                    {processing ? (
                      <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                    ) : null}
                    {t('settings.privacy.erase.confirm')}
                  </Button>
                </AlertDialogFooter>
              </>
            )}
          </Form>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
