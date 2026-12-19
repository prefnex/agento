import { Head, router } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import AdminLayout from '~/layouts/admin'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import { ConnectorBrandIcon } from '~/components/common/brand_icons'
import PageHeader from '~/components/common/page_header'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Switch } from '~/components/ui/switch'
import { useTranslation } from '~/hooks/use_translation'
import { urlFor } from '~/client'
import type { Data } from '@generated/data'

type AdminConnector = Data.Connections.AdminConnectorSettings['connectors'][number]
type PageProps = Data.Connections.AdminConnectorSettings

/**
 * Admin → Connectors (K062-Q1 A): per-connector OAuth apps stored
 * encrypted (write-only — blank means keep, values never render
 * back), the INT-42 enable toggle per connector, and the INT-05
 * `connections_max_active` cap. Env values override the dashboard
 * when set and are reported as the source, exactly like Channels.
 */
export default function AdminConnectors({ connectors, maxActive }: PageProps) {
  const { t } = useTranslation()

  const sourceLabel = (connector: AdminConnector) =>
    !connector.configured
      ? t('admin.connectors.status.notSet')
      : connector.source === 'env'
        ? t('admin.connectors.status.sourceEnv')
        : t('admin.connectors.status.sourceDashboard')

  const setEnabled = (connector: AdminConnector, enabled: boolean) => {
    router.patch(
      urlFor('admin.connectors.enabled.update'),
      { connectorId: connector.id, enabled: enabled ? '1' : '0' },
      { preserveScroll: true }
    )
  }

  return (
    <AdminLayout>
      <Head title={t('admin.connectors.title')} />

      <div className="flex flex-col gap-2">
        <PageHeader title={t('admin.connectors.title')} />
        <p className="text-sm text-muted-foreground">{t('admin.connectors.subtitle')}</p>
      </div>

      <div className="flex flex-col gap-8">
        {connectors.map((connector) => (
          <GroupedList
            key={connector.id}
            title={
              <span className="flex items-center gap-2">
                <ConnectorBrandIcon connectorId={connector.id} className="size-5 shrink-0" />
                {t(connector.displayNameKey)}
              </span>
            }
          >
            <GroupedListRow>
              <div className="flex flex-wrap items-center gap-2">
                {connector.configured ? (
                  <Badge variant="success">{t('admin.channels.status.configured')}</Badge>
                ) : (
                  <Badge variant="warning">{t('admin.channels.status.notConfigured')}</Badge>
                )}
                <span className="text-sm text-muted-foreground">{sourceLabel(connector)}</span>
              </div>
              <span className="flex items-center gap-2">
                <span className="text-sm">{t('admin.connectors.enabled.label')}</span>
                <Switch
                  checked={connector.enabled}
                  onCheckedChange={(checked) => setEnabled(connector, checked)}
                  aria-label={`${t(connector.displayNameKey)} ${t('admin.connectors.enabled.label')}`}
                />
              </span>
            </GroupedListRow>
            <GroupedListRow>
              <p className="text-xs text-muted-foreground">{t('admin.connectors.enabled.hint')}</p>
            </GroupedListRow>
            <GroupedListRow className="items-start">
              <Form
                route="admin.connectors.credentials.update"
                method="patch"
                className="flex w-full flex-col gap-3"
              >
                <input type="hidden" name="connectorId" value={connector.id} />
                <Field>
                  <FieldLabel htmlFor={`connector-${connector.id}-client-id`}>
                    {t('admin.connectors.credentials.clientId')}
                  </FieldLabel>
                  <Input
                    id={`connector-${connector.id}-client-id`}
                    name="clientId"
                    dir="ltr"
                    autoComplete="off"
                    placeholder={connector.hasClientId ? '••••' : ''}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`connector-${connector.id}-client-secret`}>
                    {t('admin.connectors.credentials.clientSecret')}
                  </FieldLabel>
                  <Input
                    id={`connector-${connector.id}-client-secret`}
                    name="clientSecret"
                    type="password"
                    dir="ltr"
                    autoComplete="new-password"
                    placeholder={connector.hasClientSecret ? '••••' : ''}
                  />
                  <FieldDescription>{t('admin.connectors.credentials.keepHint')}</FieldDescription>
                </Field>
                <span className="flex flex-wrap gap-2">
                  <Button type="submit" size="sm">
                    {t('admin.connectors.credentials.save')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      router.post(
                        urlFor('admin.connectors.credentials.clear'),
                        { connectorId: connector.id },
                        { preserveScroll: true }
                      )
                    }
                  >
                    {t('admin.connectors.credentials.clear')}
                  </Button>
                </span>
              </Form>
            </GroupedListRow>
          </GroupedList>
        ))}

        <Form route="admin.connectors.limits.update" method="patch" className="flex flex-col gap-3">
          <GroupedList title={t('admin.connectors.limits.title')}>
            <GroupedListRow className="items-start">
              <Field className="w-full max-w-xs">
                <FieldLabel htmlFor="connections-max-active">
                  {t('admin.connectors.limits.maxActive')}
                </FieldLabel>
                <Input
                  id="connections-max-active"
                  name="maxActive"
                  type="number"
                  min="0"
                  dir="ltr"
                  defaultValue={maxActive ?? ''}
                />
                <FieldDescription>{t('admin.connectors.limits.maxActiveHint')}</FieldDescription>
              </Field>
            </GroupedListRow>
          </GroupedList>
          <Button type="submit" size="sm" className="w-fit">
            {t('admin.connectors.limits.save')}
          </Button>
        </Form>
      </div>
    </AdminLayout>
  )
}
