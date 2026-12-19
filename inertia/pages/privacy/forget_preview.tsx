import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { ShieldAlert } from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { useTranslation } from '~/hooks/use_translation'
import type { InertiaProps } from '~/types'

type PreviewItem = { kind: string; id: string; label: string }
type PreviewCounts = {
  memories: number
  messages: number
  conversations: number
  files: number
  secrets: number
  identities: number
  dedupeKeys: number
  preferences: number
  tasks: number
  approvals: number
  imports: number
  profiles: number
}

type PageProps = InertiaProps<{
  deletionRequestId: string | null
  preview: {
    scope: string
    items: PreviewItem[]
    counts: PreviewCounts
    externalActionsNote: boolean
    unavailable: string | null
  }
}>

/**
 * Forget confirm (K046, screens §3.8/FGT-03..05): the exact resolved
 * set — target rows plus everything derived from them — listed
 * before anything is deleted. Confirm executes exactly this set;
 * cancel drops the pending preview and erases nothing. The file
 * scope renders its typed unavailable state until K049's vault
 * tables land.
 */
export default function ForgetPreview({ deletionRequestId, preview }: PageProps) {
  const { t } = useTranslation()
  const countEntries = Object.entries(preview.counts).filter(([, count]) => count > 0)

  return (
    <>
      <Head title={t('privacy.title')} />
      <div className="flex flex-col gap-2">
        <PageHeader title={t('privacy.title')} />
        <p className="text-sm text-muted-foreground">{t('privacy.scopes.' + preview.scope)}</p>
      </div>

      {preview.unavailable ? (
        <Alert variant="info">
          <ShieldAlert aria-hidden="true" className="size-4" />
          <AlertDescription>
            <span className="font-medium">{t('privacy.preview.unavailableTitle')}</span>
            {' — '}
            {t('privacy.preview.unavailableDescription')}
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t('privacy.preview.description')}</p>

          {countEntries.length > 0 ? (
            <Card>
              <ul className="flex flex-col gap-1 text-sm">
                {countEntries.map(([key, count]) => (
                  <li key={key} className="flex items-center justify-between gap-2">
                    <span>{t(`privacy.counts.${key}`)}</span>
                    <span className="font-medium">{count}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {preview.items.length > 0 ? (
            <Card>
              <ul className="flex flex-col gap-2 text-sm">
                {preview.items.map((item) => (
                  <li key={`${item.kind}:${item.id}`} dir="auto" className="break-words">
                    {item.label}
                  </li>
                ))}
              </ul>
            </Card>
          ) : (
            <Card>
              <p className="text-sm text-muted-foreground">{t('privacy.preview.empty')}</p>
            </Card>
          )}

          {preview.externalActionsNote ? (
            <Alert variant="info">
              <ShieldAlert aria-hidden="true" className="size-4" />
              <AlertDescription>{t('privacy.externalNote')}</AlertDescription>
            </Alert>
          ) : null}

          {preview.scope === 'everything' ? (
            <Alert variant="info">
              <AlertDescription>{t('privacy.everythingNote')}</AlertDescription>
            </Alert>
          ) : null}

          {deletionRequestId ? (
            <div className="flex flex-wrap items-center gap-2">
              <Form
                route="privacy.forgetCancel"
                routeParams={{ id: deletionRequestId }}
                method="post"
                options={{ preserveScroll: true }}
              >
                {({ processing }) => (
                  <Button type="submit" variant="ghost" disabled={processing}>
                    {t('privacy.preview.cancel')}
                  </Button>
                )}
              </Form>
              <Form
                route="privacy.forgetConfirm"
                routeParams={{ id: deletionRequestId }}
                method="post"
                options={{ preserveScroll: true }}
              >
                {({ processing }) => (
                  <Button type="submit" variant="destructive" disabled={processing}>
                    {t('privacy.preview.confirm')}
                  </Button>
                )}
              </Form>
            </div>
          ) : null}
        </>
      )}
    </>
  )
}

ForgetPreview.layout = [AppLayout]
