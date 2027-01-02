import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Pencil, Plus } from 'lucide-react'
import AdminLayout from '~/layouts/admin'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { Field, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { useTranslation } from '~/hooks/use_translation'
import { formatBytes } from '~/lib/format'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type Backend = Data.Vault.StorageBackend & { isPrimary: boolean }

type PageProps = InertiaProps<{
  backends: Backend[]
  vaultLimits: { maxFileSizeBytes: number | null; managedQuotaBytes: number | null }
  extensionPages: Array<{ key: string; labelKey: string; routeName: string; icon: string }>
}>

const STATUSES = ['active', 'read_only', 'draining'] as const

/**
 * Admin → Storage backends (K049, FS-08/FS-12): the managed-backend
 * registry. Connection configs are write-only — blank secret fields
 * keep the stored values and nothing secret is rendered back.
 */
export default function StorageBackends({ backends, vaultLimits }: PageProps) {
  const { t, locale } = useTranslation()
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Backend | null>(null)
  const [createKind, setCreateKind] = useState('local')
  const [createStatus, setCreateStatus] = useState('active')
  const [editStatus, setEditStatus] = useState('active')

  const openEdit = (backend: Backend) => {
    setEditing(backend)
    setEditStatus(backend.status)
  }

  const statusBadge = (status: string) =>
    status === 'active' ? (
      <Badge variant="success">{t(`admin.storageBackends.statuses.${status}`)}</Badge>
    ) : (
      <Badge variant="warning">{t(`admin.storageBackends.statuses.${status}`)}</Badge>
    )

  const formFields = (backend: Backend | null) => (
    <>
      <Field>
        <FieldLabel>{t('admin.storageBackends.name')}</FieldLabel>
        <Input name="name" defaultValue={backend?.name ?? ''} required />
      </Field>
      {!backend ? (
        <Field>
          <FieldLabel>{t('admin.storageBackends.kind')}</FieldLabel>
          <input type="hidden" name="kind" value={createKind} />
          <Select
            value={createKind}
            onValueChange={(value) => setCreateKind(value ?? 'local')}
            items={[
              { value: 'local', label: t('admin.storageBackends.kinds.local') },
              { value: 's3', label: t('admin.storageBackends.kinds.s3') },
            ]}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="local">{t('admin.storageBackends.kinds.local')}</SelectItem>
              <SelectItem value="s3">{t('admin.storageBackends.kinds.s3')}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      ) : null}
      <Field>
        <FieldLabel>{t('admin.storageBackends.status')}</FieldLabel>
        <input type="hidden" name="status" value={backend ? editStatus : createStatus} />
        <Select
          value={backend ? editStatus : createStatus}
          onValueChange={(value) => {
            if (backend) {
              setEditStatus(value ?? 'active')
            } else {
              setCreateStatus(value ?? 'active')
            }
          }}
          items={STATUSES.map((status) => ({
            value: status,
            label: t(`admin.storageBackends.statuses.${status}`),
          }))}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {t(`admin.storageBackends.statuses.${status}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel>{t('admin.storageBackends.weight')}</FieldLabel>
        <Input name="weight" type="number" min={1} defaultValue={backend?.weight ?? 1} required />
      </Field>
      <Field>
        <FieldLabel>{t('admin.storageBackends.capacity')}</FieldLabel>
        <Input
          name="capacityBytes"
          type="number"
          min={0}
          defaultValue={backend?.capacityBytes ?? ''}
          placeholder=""
        />
      </Field>
      <Field>
        <FieldLabel>{t('admin.storageBackends.config.localLocation')}</FieldLabel>
        <Input name="location" dir="ltr" />
      </Field>
      <Field>
        <FieldLabel>{t('admin.storageBackends.config.region')}</FieldLabel>
        <Input name="region" dir="ltr" />
      </Field>
      <Field>
        <FieldLabel>{t('admin.storageBackends.config.bucket')}</FieldLabel>
        <Input name="bucket" dir="ltr" />
      </Field>
      <Field>
        <FieldLabel>{t('admin.storageBackends.config.endpoint')}</FieldLabel>
        <Input name="endpoint" dir="ltr" />
      </Field>
      <Field>
        <FieldLabel>{t('admin.storageBackends.config.accessKeyId')}</FieldLabel>
        <Input name="accessKeyId" dir="ltr" autoComplete="off" />
      </Field>
      <Field>
        <FieldLabel>{t('admin.storageBackends.config.secretAccessKey')}</FieldLabel>
        <Input name="secretAccessKey" type="password" dir="ltr" autoComplete="new-password" />
      </Field>
      <Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="forcePathStyle" value="true" className="size-4" />
          {t('admin.storageBackends.config.forcePathStyle')}
        </label>
      </Field>
      <Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="supportsACL" value="true" className="size-4" />
          {t('admin.storageBackends.config.supportsACL')}
        </label>
      </Field>
    </>
  )

  return (
    <>
      <Head title={t('admin.storageBackends.title')} />

      <div className="flex flex-col gap-2">
        <PageHeader title={t('admin.storageBackends.title')} />
        <p className="text-sm text-muted-foreground">{t('admin.storageBackends.subtitle')}</p>
      </div>

      <div className="flex justify-end">
        <Button type="button" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" />
          {t('admin.storageBackends.add')}
        </Button>
      </div>

      <GroupedList>
        {backends.map((backend) => (
          <GroupedListRow key={backend.id}>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <span dir="auto" className="font-medium">
                  {backend.name}
                </span>
                {statusBadge(backend.status)}
                <Badge variant="neutral">{t(`admin.storageBackends.kinds.${backend.kind}`)}</Badge>
                {backend.isPrimary ? (
                  <Badge variant="success">{t('admin.storageBackends.primary')}</Badge>
                ) : null}
              </span>
              <span className="text-xs text-muted-foreground">
                {t('admin.storageBackends.weight')}: {backend.weight}
                {' · '}
                {t('admin.storageBackends.used')}: {formatBytes(backend.usedBytes, locale)}
                {backend.capacityBytes !== null
                  ? ` / ${formatBytes(backend.capacityBytes, locale)}`
                  : ''}
              </span>
            </span>
            {backend.isPrimary ? null : backend.status === 'active' ? (
              <Form
                route="admin.storageBackends.primary.update"
                method="patch"
                options={{ preserveScroll: true }}
              >
                {({ processing }) => (
                  <>
                    <input type="hidden" name="backendId" value={backend.id} />
                    <Button type="submit" variant="secondary" size="sm" disabled={processing}>
                      {t('admin.storageBackends.makePrimary')}
                    </Button>
                  </>
                )}
              </Form>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('admin.storageBackends.edit')}
              title={t('admin.storageBackends.edit')}
              onClick={() => openEdit(backend)}
            >
              <Pencil aria-hidden="true" className="size-4" />
            </Button>
          </GroupedListRow>
        ))}
      </GroupedList>

      <Form
        route="admin.storageBackends.limits.update"
        method="patch"
        options={{ preserveScroll: true }}
      >
        {({ processing }) => (
          <GroupedList title={t('admin.storageBackends.limits.title')}>
            <GroupedListRow>
              <Field>
                <FieldLabel>{t('admin.storageBackends.limits.maxFileSize')}</FieldLabel>
                <Input
                  name="maxFileSizeBytes"
                  type="number"
                  min={0}
                  dir="ltr"
                  defaultValue={vaultLimits.maxFileSizeBytes ?? ''}
                />
              </Field>
              <Field>
                <FieldLabel>{t('admin.storageBackends.limits.managedQuota')}</FieldLabel>
                <Input
                  name="managedQuotaBytes"
                  type="number"
                  min={0}
                  dir="ltr"
                  defaultValue={vaultLimits.managedQuotaBytes ?? ''}
                />
              </Field>
              <Button type="submit" disabled={processing}>
                {t('admin.storageBackends.save')}
              </Button>
            </GroupedListRow>
            <GroupedListRow>
              <p className="text-sm text-muted-foreground">
                {t('admin.storageBackends.limits.hint')}
              </p>
            </GroupedListRow>
          </GroupedList>
        )}
      </Form>

      <Dialog
        open={creating}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false)
          }
        }}
      >
        <DialogContent>
          <Form
            route="admin.storageBackends.store"
            method="post"
            options={{ preserveScroll: true }}
            onSuccess={() => setCreating(false)}
          >
            {({ processing }) => (
              <>
                <DialogHeader>
                  <DialogTitle>{t('admin.storageBackends.add')}</DialogTitle>
                  <DialogDescription>{t('admin.storageBackends.subtitle')}</DialogDescription>
                </DialogHeader>
                {formFields(null)}
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={processing}
                    onClick={() => setCreating(false)}
                  >
                    {t('admin.storageBackends.cancel')}
                  </Button>
                  <Button type="submit" disabled={processing}>
                    {t('admin.storageBackends.save')}
                  </Button>
                </div>
              </>
            )}
          </Form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null)
          }
        }}
      >
        <DialogContent>
          {editing ? (
            <Form
              key={editing.id}
              route="admin.storageBackends.update"
              routeParams={{ id: editing.id }}
              method="patch"
              options={{ preserveScroll: true }}
              onSuccess={() => setEditing(null)}
            >
              {({ processing }) => (
                <>
                  <DialogHeader>
                    <DialogTitle>{t('admin.storageBackends.edit')}</DialogTitle>
                    <DialogDescription>{editing.name}</DialogDescription>
                  </DialogHeader>
                  {formFields(editing)}
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={processing}
                      onClick={() => setEditing(null)}
                    >
                      {t('admin.storageBackends.cancel')}
                    </Button>
                    <Button type="submit" disabled={processing}>
                      {t('admin.storageBackends.save')}
                    </Button>
                  </div>
                </>
              )}
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

StorageBackends.layout = [AdminLayout]
