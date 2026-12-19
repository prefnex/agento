import { useState } from 'react'
import { Form } from '@adonisjs/inertia/react'
import PageHeader from '~/components/common/page_header'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert_dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import type { Data } from '@generated/data'

type UserSecret = Data.Secrets.UserSecrets['secrets'][number]
type SecretKind = UserSecret['kind']

const KIND_LABEL_KEYS: Record<SecretKind, string> = {
  oauth_access: 'settings.secrets.kinds.oauthAccess',
  oauth_refresh: 'settings.secrets.kinds.oauthRefresh',
  api_key: 'settings.secrets.kinds.apiKey',
  byok: 'settings.secrets.kinds.byok',
}

const SECRET_KINDS = Object.keys(KIND_LABEL_KEYS) as SecretKind[]

/**
 * Settings → Secrets (K041, SEC-03): the secure page for API keys,
 * OAuth tokens and BYOK provider keys. Values are write-only — entered
 * here, encrypted server-side, and never rendered back; editing a row
 * means rotating to a new value (a blank field keeps the current one).
 * Data rides the shared `settingsData` prop with the other sections.
 */
export default function SecretsSettings({
  secrets = [],
  aiProviders = [],
}: Data.Secrets.UserSecrets) {
  const { t, locale } = useTranslation()
  const [kind, setKind] = useState<SecretKind>('api_key')
  const [providerId, setProviderId] = useState<string>('')
  const [secretToDelete, setSecretToDelete] = useState<UserSecret | null>(null)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageHeader title={t('settings.secrets.title')} />
        <p className="text-sm text-muted-foreground">{t('settings.secrets.description')}</p>
      </div>

      {secrets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('settings.secrets.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {secrets.map((secret) => (
            <li
              key={secret.id}
              className="flex flex-col gap-3 rounded-lg border border-border px-3 py-2"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{secret.label}</span>
                    <Badge>{t(KIND_LABEL_KEYS[secret.kind])}</Badge>
                  </span>
                  <span className="truncate text-xs text-muted-foreground" dir="ltr">
                    {secret.allowedHost}
                    {secret.createdAt
                      ? ` · ${t('settings.secrets.createdAt')} ${formatDate(secret.createdAt, locale)}`
                      : ''}
                    {secret.rotatedAt
                      ? ` · ${t('settings.secrets.rotatedAt')} ${formatDate(secret.rotatedAt, locale)}`
                      : ''}
                    {secret.expiresAt
                      ? ` · ${t('settings.secrets.expiresAt')} ${formatDate(secret.expiresAt, locale)}`
                      : ''}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setSecretToDelete(secret)}
                >
                  {t('settings.secrets.delete')}
                </Button>
              </div>
              <Form
                route="settings.secrets.rotate"
                routeParams={{ id: secret.id }}
                method="patch"
                className="flex items-end gap-2"
              >
                {({ processing }) => (
                  <>
                    <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
                      <span>{t('settings.secrets.value')}</span>
                      <Input
                        name="value"
                        type="password"
                        autoComplete="off"
                        placeholder="••••••••"
                      />
                    </label>
                    <Button type="submit" variant="secondary" disabled={processing}>
                      {t('settings.secrets.rotate')}
                    </Button>
                  </>
                )}
              </Form>
            </li>
          ))}
        </ul>
      )}

      <Form route="settings.secrets.store" method="post" className="flex flex-col gap-3">
        {({ processing }) => (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm">
                <span>{t('settings.secrets.label')}</span>
                <Input name="label" required maxLength={120} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span>{t('settings.secrets.allowedHost')}</span>
                <Input name="allowedHost" required maxLength={255} dir="ltr" />
              </label>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <span className="flex flex-col gap-1 text-sm">
                <span>{t('settings.secrets.kind')}</span>
                <input type="hidden" name="kind" value={kind} />
                <Select
                  value={kind}
                  onValueChange={(next) => setKind((next as SecretKind) ?? 'api_key')}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SECRET_KINDS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {t(KIND_LABEL_KEYS[option])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </span>
              {kind === 'byok' ? (
                <span className="flex flex-col gap-1 text-sm">
                  <span>{t('settings.secrets.aiProvider')}</span>
                  <input type="hidden" name="aiProviderId" value={providerId} />
                  <Select value={providerId} onValueChange={(next) => setProviderId(next ?? '')}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {aiProviders.map((provider) => (
                        <SelectItem key={provider.id} value={provider.id}>
                          {provider.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </span>
              ) : null}
            </div>
            <label className="flex flex-col gap-1 text-sm">
              <span>{t('settings.secrets.value')}</span>
              <Input name="value" type="password" required autoComplete="off" dir="ltr" />
              <span className="text-xs text-muted-foreground">
                {t('settings.secrets.valueHint')}
              </span>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>{t('settings.secrets.expiresAt')}</span>
              <Input name="expiresAt" dir="ltr" placeholder="2027-01-31" />
            </label>
            <div>
              <Button type="submit" disabled={processing} aria-busy={processing}>
                {t('settings.secrets.create')}
              </Button>
            </div>
          </>
        )}
      </Form>

      <AlertDialog
        open={secretToDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSecretToDelete(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.secrets.deleteConfirm.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.secrets.deleteConfirm.body')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {secretToDelete ? (
            <Form
              route="settings.secrets.destroy"
              routeParams={{ id: secretToDelete.id }}
              method="delete"
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('settings.secrets.deleteConfirm.cancel')}
                  </AlertDialogCancel>
                  <Button type="submit" variant="destructive" disabled={processing}>
                    {t('settings.secrets.deleteConfirm.confirm')}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
