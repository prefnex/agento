import { Link } from '@adonisjs/inertia/react'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { Badge } from '~/components/ui/badge'
import { buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'

type FixRoute = 'admin.aiProviders.show' | 'admin.channels.show' | 'admin.instance.show'

const STATUS_BADGES: Record<
  Data.System.SystemSettings['checks'][number]['status'],
  { variant: 'success' | 'destructive' | 'warning' | 'neutral'; labelKey: string }
> = {
  ok: { variant: 'success', labelKey: 'settings.system.status.ok' },
  missing: { variant: 'destructive', labelKey: 'settings.system.status.missing' },
  misconfigured: { variant: 'warning', labelKey: 'settings.system.status.misconfigured' },
  unknown: { variant: 'neutral', labelKey: 'settings.system.status.unknown' },
}

/**
 * Settings → System status (K059, P025 SCL-02/04/09/10): the instance
 * admin's live prerequisite checks — PostgreSQL extensions, Redis,
 * queues/worker, master key, AI providers, Telegram, mail, disk.
 * Read-only (SCL-11): each problem row links to the gated page that
 * fixes it when one exists; infrastructure hints are text only. Data
 * rides the shared `settingsData` prop (K033); instance_admin only.
 */
export default function SystemSettings({ checks = [] }: Data.System.SystemSettings) {
  const { t } = useTranslation()

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageHeader title={t('settings.system.title')} />
        <p className="text-sm text-muted-foreground">{t('settings.system.description')}</p>
      </div>

      <GroupedList title={t('settings.system.title')}>
        {checks.map((check) => {
          const badge = STATUS_BADGES[check.status]
          return (
            <GroupedListRow key={check.key}>
              <div className="flex w-full flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{t(check.labelKey)}</span>
                    <Badge variant={badge.variant}>{t(badge.labelKey)}</Badge>
                  </span>
                  {check.detailKey ? (
                    <span className="text-sm text-muted-foreground">
                      {t(check.detailKey, check.detailParams)}
                    </span>
                  ) : null}
                </div>
                {check.actionRoute ? (
                  <Link
                    route={check.actionRoute as FixRoute}
                    className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
                  >
                    {t('settings.system.fix')}
                  </Link>
                ) : null}
              </div>
            </GroupedListRow>
          )
        })}
      </GroupedList>
    </div>
  )
}
