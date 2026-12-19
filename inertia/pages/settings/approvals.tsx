import { Form } from '@adonisjs/inertia/react'
import PageHeader from '~/components/common/page_header'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import type { Data } from '@generated/data'

/**
 * Settings → Approvals (K040, APR-23): the owner's standing
 * pre-approvals — narrow by construction (one action type, one
 * named counterparty, amount cap for money, ≤30d expiry), created
 * and cancelled from here. Data rides the shared `settingsData`
 * prop with the other four sections (K033).
 */
export default function ApprovalsSettings({
  standingApprovals = [],
}: Data.Approvals.StandingApprovals) {
  const { t, locale } = useTranslation()

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageHeader title={t('settings.approvals.title')} />
        <p className="text-sm text-muted-foreground">{t('settings.approvals.description')}</p>
      </div>

      {standingApprovals.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('settings.approvals.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {standingApprovals.map((standing) => (
            <li
              key={standing.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"
            >
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium">{standing.actionType}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {standing.counterparty ?? '—'}
                  {standing.amountCapMinor !== null
                    ? ` · ${standing.amountCapMinor} ${standing.currency ?? ''}`
                    : ''}
                  {standing.expiresAt
                    ? ` · ${t('settings.approvals.expiresAt')} ${formatDate(standing.expiresAt, locale)}`
                    : ''}
                </span>
              </div>
              <Form
                route="settings.approvals.destroy"
                routeParams={{ id: standing.id }}
                method="delete"
              >
                {({ processing }) => (
                  <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    disabled={processing}
                    aria-busy={processing}
                  >
                    {t('settings.approvals.cancel')}
                  </Button>
                )}
              </Form>
            </li>
          ))}
        </ul>
      )}

      <Form route="settings.approvals.store" method="post" className="flex flex-col gap-3">
        {({ processing }) => (
          <>
            <label className="flex flex-col gap-1 text-sm">
              <span>{t('settings.approvals.actionType')}</span>
              <Input name="actionType" required maxLength={100} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>{t('settings.approvals.counterparty')}</span>
              <Input name="counterparty" required maxLength={255} />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-sm">
                <span>{t('settings.approvals.amountCapMinor')}</span>
                <Input name="amountCapMinor" type="number" min={0} step={1} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span>{t('settings.approvals.currency')}</span>
                <Input name="currency" maxLength={3} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span>{t('settings.approvals.expiresInDays')}</span>
                <Input name="expiresInDays" type="number" min={1} max={30} step={1} />
              </label>
            </div>
            <div>
              <Button type="submit" disabled={processing} aria-busy={processing}>
                {t('settings.approvals.create')}
              </Button>
            </div>
          </>
        )}
      </Form>
    </div>
  )
}
