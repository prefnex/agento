import { useState } from 'react'
import { Link } from '@adonisjs/inertia/react'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { Badge } from '~/components/ui/badge'
import { Button, buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'

type FixRoute = 'admin.aiProviders.show' | 'admin.channels.show' | 'admin.instance.show'

const UPDATE_COMMAND = 'sudo agento update'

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
 * Settings → System status (K059, K075, P025 SCL-02/04/09/10): the
 * instance admin's live prerequisite checks plus cached release version
 * info (`OSS-10`). Read-only (SCL-11): each problem row links to the
 * gated page that fixes it when one exists. Data rides the shared
 * `settingsData` prop (K033); instance_admin only.
 */
export default function SystemSettings({
  checks = [],
  currentVersion,
  updateInfo,
}: Data.System.SystemSettings) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(UPDATE_COMMAND)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageHeader title={t('settings.system.title')} />
        <p className="text-sm text-muted-foreground">{t('settings.system.description')}</p>
      </div>

      {currentVersion ? (
        <GroupedList title={t('settings.system.update.title')}>
          <GroupedListRow>
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">
                    {t('settings.system.update.currentVersion')}
                  </span>
                  <Badge variant="neutral">{`v${currentVersion}`}</Badge>
                  {updateInfo?.updateAvailable ? (
                    <Badge variant="warning">
                      {t('settings.system.update.available', {
                        version: `v${updateInfo.latestVersion}`,
                      })}
                    </Badge>
                  ) : updateInfo ? (
                    <Badge variant="success">{t('settings.system.update.upToDate')}</Badge>
                  ) : null}
                </span>
                {updateInfo?.updateAvailable ? (
                  <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <span>{t('settings.system.update.commandHint')}</span>
                    <code className="rounded bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                      {UPDATE_COMMAND}
                    </code>
                  </span>
                ) : null}
              </div>

              {updateInfo?.updateAvailable ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={handleCopyCommand}>
                    {copied
                      ? t('settings.system.update.copied')
                      : t('settings.system.update.copyCommand')}
                  </Button>
                  <a
                    href={updateInfo.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
                  >
                    {t('settings.system.update.releaseNotes')}
                  </a>
                </div>
              ) : null}
            </div>
          </GroupedListRow>
        </GroupedList>
      ) : null}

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
