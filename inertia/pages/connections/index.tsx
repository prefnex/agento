import { useState } from 'react'
import { Head, router } from '@inertiajs/react'
import { Link } from '@adonisjs/inertia/react'
import { ConnectorBrandIcon } from '~/components/common/brand_icons'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import Segmented from '~/components/common/segmented'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert_dialog'
import { Badge } from '~/components/ui/badge'
import { Button, buttonVariants } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Checkbox } from '~/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { Label } from '~/components/ui/label'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import { urlFor } from '~/client'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'
import type { JSONDataTypes } from '@adonisjs/core/types/transformers'

type AvailableConnector = {
  id: string
  category: string
  displayNameKey: string
  enabled: boolean
  configured: boolean
  tools: string[]
  scopeNoteKey: string | null
} & Record<string, JSONDataTypes>

type ConnectionItem = Data.Connections.Connection

type PageProps = {
  available: AvailableConnector[]
  connections: ConnectionItem[]
}

const CATEGORIES = ['email', 'calendar', 'files', 'work', 'shopping', 'social'] as const

/**
 * Connections (K062, screens §3.10): segmented Available/Connected.
 * Available tiles group by category with a connect button opening
 * the provider's official page (INT-04); disabled connectors hide
 * their tile (INT-42). Connected rows carry status, access level,
 * last used and dependent tasks; the detail dialog holds the
 * segmented level (raising routes through the incremental OAuth
 * round), permissions, tools placeholder, reconnect when stopped,
 * and the disconnect alert naming what will stop (INT-06/22).
 */
export default function Connections({ available, connections }: PageProps) {
  const { t, locale } = useTranslation()
  const [tab, setTab] = useState<'available' | 'connected'>('available')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [disconnectOpen, setDisconnectOpen] = useState(false)
  const [eraseMemories, setEraseMemories] = useState(false)

  const selected = connections.find((connection) => connection.id === selectedId) ?? null
  const visibleAvailable = available.filter((connector) => connector.enabled)

  const changeAccessLevel = (connection: ConnectionItem, level: string) => {
    if (level === connection.accessLevel) {
      return
    }
    if (level === 'write') {
      // INT-11: raising goes through the provider page for the added scopes.
      const startUrl = `${urlFor('connections.oauth.start', { connector: connection.connector })}?intent=upgrade&connectionId=${connection.id}`
      window.location.assign(startUrl)
      return
    }
    router.patch(
      urlFor('connections.accessLevel.update', { id: connection.id }),
      { accessLevel: 'read' },
      { preserveScroll: true }
    )
  }

  const submitDisconnect = () => {
    if (!selected) {
      return
    }
    router.post(
      urlFor('connections.disconnect', { id: selected.id }),
      { eraseMemories: eraseMemories ? '1' : '0' },
      {
        preserveScroll: true,
        onFinish: () => {
          setDisconnectOpen(false)
          setSelectedId(null)
          setEraseMemories(false)
        },
      }
    )
  }

  return (
    <AppLayout>
      <Head title={t('connections.title')} />
      <PageHeader title={t('connections.title')} />
      <p className="text-sm text-muted-foreground">{t('connections.subtitle')}</p>

      <div className="flex flex-col gap-4">
        <Segmented
          value={tab}
          onChange={(value) => setTab(value as 'available' | 'connected')}
          ariaLabel={t('connections.title')}
          options={[
            { value: 'available', label: t('connections.availableTab') },
            { value: 'connected', label: t('connections.connectedTab') },
          ]}
        />

        {tab === 'available' ? (
          <div className="flex flex-col gap-6">
            {CATEGORIES.map((category) => {
              const tiles = visibleAvailable.filter((connector) => connector.category === category)
              if (tiles.length === 0) {
                return null
              }
              return (
                <section key={category} className="flex flex-col gap-2">
                  <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    {t(`connections.category.${category}`)}
                  </h2>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {tiles.map((connector) => (
                      <Card key={connector.id} className="flex flex-col gap-2 p-4">
                        <span className="flex items-center gap-2">
                          <ConnectorBrandIcon
                            connectorId={connector.id}
                            className="size-6 shrink-0"
                          />
                          <span className="text-sm font-medium">{t(connector.displayNameKey)}</span>
                        </span>
                        {connector.tools.length > 0 ? (
                          <span className="text-xs text-muted-foreground">
                            {connector.tools.join(', ')}
                          </span>
                        ) : null}
                        {connector.scopeNoteKey ? (
                          <span className="text-xs text-muted-foreground">
                            {t(connector.scopeNoteKey)}
                          </span>
                        ) : null}
                        {connector.configured ? (
                          <Link
                            route="connections.oauth.start"
                            routeParams={{ connector: connector.id }}
                            className={cn(
                              buttonVariants({ variant: 'secondary' }),
                              'mt-auto w-fit'
                            )}
                          >
                            {t('connections.connect')}
                          </Link>
                        ) : (
                          <span className="mt-auto text-xs text-muted-foreground">
                            {t('connections.notConfigured')}
                          </span>
                        )}
                      </Card>
                    ))}
                  </div>
                </section>
              )
            })}
          </div>
        ) : connections.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('connections.emptyConnected')}</p>
        ) : (
          <GroupedList>
            {connections.map((connection) => (
              <GroupedListRow key={connection.id}>
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3 text-start"
                  onClick={() => setSelectedId(connection.id)}
                >
                  <ConnectorBrandIcon
                    connectorId={connection.connector}
                    className="size-5 shrink-0"
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">
                      {t(connection.displayNameKey)}
                      {connection.label ? (
                        <span className="text-muted-foreground"> · {connection.label}</span>
                      ) : null}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {t(`connections.accessLevel.${connection.accessLevel}`)}
                      {' · '}
                      {connection.lastUsedAt
                        ? `${t('connections.lastUsed')} ${formatDate(connection.lastUsedAt, locale, { dateStyle: 'medium', timeStyle: 'short' })}`
                        : t('connections.neverUsed')}
                      {connection.dependentTasks.length > 0
                        ? ` · ${t('connections.dependentTasks')}: ${connection.dependentTasks
                            .map((task) => (task.title?.trim() ? task.title : task.id.slice(0, 8)))
                            .join(', ')}`
                        : ''}
                    </span>
                  </span>
                </button>
                <Badge variant={connection.status === 'active' ? 'brand' : 'warning'}>
                  {t(`connections.status.${connection.status}`)}
                </Badge>
              </GroupedListRow>
            ))}
          </GroupedList>
        )}
      </div>

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelectedId(null)}>
        <DialogContent>
          {selected ? (
            <div className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <ConnectorBrandIcon
                    connectorId={selected.connector}
                    className="size-6 shrink-0"
                  />
                  <span>
                    {t(selected.displayNameKey)}
                    {selected.label ? ` · ${selected.label}` : ''}
                  </span>
                </DialogTitle>
                <DialogDescription>
                  {t(`connections.status.${selected.status}`)}
                  {' · '}
                  {t(`connections.accessLevel.${selected.accessLevel}`)}
                  {' · '}
                  {selected.lastUsedAt
                    ? `${t('connections.lastUsed')} ${formatDate(selected.lastUsedAt, locale, { dateStyle: 'medium', timeStyle: 'short' })}`
                    : t('connections.neverUsed')}
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-col gap-1.5">
                <Label>{t('connections.permissionsTitle')}</Label>
                <Segmented
                  value={selected.accessLevel}
                  onChange={(value) => changeAccessLevel(selected, value)}
                  ariaLabel={t('connections.permissionsTitle')}
                  disabled={selected.status === 'revoked'}
                  options={[
                    { value: 'read', label: t('connections.accessLevel.read') },
                    { value: 'write', label: t('connections.accessLevel.write') },
                  ]}
                />
                <span className="flex flex-wrap gap-1">
                  {selected.permissions.map((grant) => (
                    <Badge key={`${grant.permission}:${grant.resource ?? ''}`} variant="neutral">
                      {grant.permission}
                      {grant.resource ? ` (${grant.resource})` : ''}
                    </Badge>
                  ))}
                </span>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label>{t('connections.toolsTitle')}</Label>
                {selected.tools.length > 0 ? (
                  <span className="flex flex-wrap gap-1">
                    {selected.tools.map((tool) => (
                      <Badge key={tool} variant="neutral">
                        {tool}
                      </Badge>
                    ))}
                  </span>
                ) : (
                  <p className="text-sm text-muted-foreground">{t('connections.toolsEmpty')}</p>
                )}
                {selected.scopeNoteKey ? (
                  <p className="text-sm text-muted-foreground">{t(selected.scopeNoteKey)}</p>
                ) : null}
              </div>

              {selected.dependentTasks.length > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('connections.dependentTasks')}:{' '}
                  {selected.dependentTasks
                    .map((task) => (task.title?.trim() ? task.title : task.id.slice(0, 8)))
                    .join(', ')}
                </p>
              ) : null}

              <div className="flex items-center gap-2">
                {selected.status === 'stopped' ? (
                  <Link
                    route="connections.oauth.start"
                    routeParams={{ connector: selected.connector }}
                    qs={{ intent: 'reconnect', connectionId: selected.id }}
                    className={buttonVariants({ variant: 'ghost' })}
                  >
                    {t('connections.reconnect')}
                  </Link>
                ) : null}
                {selected.status !== 'revoked' ? (
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => setDisconnectOpen(true)}
                  >
                    {t('connections.disconnect')}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={disconnectOpen} onOpenChange={setDisconnectOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('connections.disconnectTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {selected && selected.dependentTasks.length > 0
                ? t('connections.disconnectDescription', {
                    tasks: selected.dependentTasks
                      .map((task) => (task.title?.trim() ? task.title : task.id.slice(0, 8)))
                      .join(', '),
                  })
                : t('connections.disconnectNoTasks')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex items-start gap-2">
            <Checkbox
              id="connections-erase-memories"
              checked={eraseMemories}
              onCheckedChange={(checked) => setEraseMemories(checked === true)}
            />
            <div className="flex flex-col gap-0.5">
              <Label htmlFor="connections-erase-memories">{t('connections.eraseMemories')}</Label>
              <p className="text-xs text-muted-foreground">{t('connections.eraseMemoriesHint')}</p>
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('connections.cancel')}</AlertDialogCancel>
            <Button type="button" variant="destructive" onClick={submitDisconnect}>
              {t('connections.disconnect')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  )
}
