import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Plus } from 'lucide-react'
import AdminLayout from '~/layouts/admin'
import ReauthDialog from '~/components/auth/reauth_dialog'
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
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type Account = Data.Account.InstanceAccount

type PageProps = InertiaProps<{
  accounts: Account[]
  currentUserId: string
  reauthFresh: boolean
  hasPasskeys: boolean
  extensionPages: Array<{ key: string; labelKey: string; routeName: string; icon: string }>
}>

/**
 * Admin → Accounts (K183): this host's accounts — add family
 * accounts (no seat limit), suspend and restore. Sensitive actions
 * ask for re-authentication first when the 15-minute window has
 * lapsed (IAM-14), then confirm in a dialog.
 */
export default function InstanceAccounts({
  accounts,
  currentUserId,
  reauthFresh,
  hasPasskeys,
}: PageProps) {
  const { t, locale } = useTranslation()
  const [creating, setCreating] = useState(false)
  const [reauthOpen, setReauthOpen] = useState(false)
  const [pending, setPending] = useState<{
    account: Account
    action: 'suspend' | 'restore'
  } | null>(null)
  const [createLocale, setCreateLocale] = useState(locale === 'ar' ? 'ar' : 'en')

  const requestAccountAction = (account: Account, action: 'suspend' | 'restore') => {
    if (!reauthFresh) {
      setPending({ account, action })
      setReauthOpen(true)
      return
    }
    setPending({ account, action })
  }

  const requestCreate = () => {
    if (!reauthFresh) {
      setPending(null)
      setReauthOpen(true)
      return
    }
    setCreating(true)
  }

  const statusBadge = (status: string) =>
    status === 'active' ? (
      <Badge variant="success">{t(`admin.accounts.statuses.${status}`)}</Badge>
    ) : status === 'suspended' ? (
      <Badge variant="destructive">{t(`admin.accounts.statuses.${status}`)}</Badge>
    ) : (
      <Badge variant="neutral">{t(`admin.accounts.statuses.${status}`)}</Badge>
    )

  return (
    <>
      <Head title={t('admin.accounts.title')} />
      <PageHeader title={t('admin.accounts.title')} />
      <p className="text-sm text-muted-foreground">{t('admin.accounts.subtitle')}</p>

      <div className="flex justify-end">
        <Button type="button" onClick={requestCreate}>
          <Plus aria-hidden="true" />
          {t('admin.accounts.add')}
        </Button>
      </div>

      <GroupedList>
        {accounts.map((account) => (
          <GroupedListRow key={account.id}>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <span dir="auto" className="font-medium">
                  {account.fullName?.trim() || account.email}
                </span>
                {statusBadge(account.status)}
                {account.role === 'instance_admin' ? (
                  <Badge variant="neutral">{t('admin.accounts.roles.instance_admin')}</Badge>
                ) : null}
              </span>
              <span className="text-xs text-muted-foreground" dir="ltr">
                {account.email}
              </span>
            </span>
            {account.id !== currentUserId && account.status !== 'closed' ? (
              account.status === 'suspended' ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => requestAccountAction(account, 'restore')}
                >
                  {t('admin.accounts.restoreAction')}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => requestAccountAction(account, 'suspend')}
                >
                  {t('admin.accounts.suspendAction')}
                </Button>
              )
            ) : null}
          </GroupedListRow>
        ))}
      </GroupedList>

      <Dialog
        open={creating}
        onOpenChange={(open) => {
          if (!open) setCreating(false)
        }}
      >
        <DialogContent>
          <Form
            route="admin.accounts.store"
            method="post"
            options={{ preserveScroll: true }}
            onSuccess={() => setCreating(false)}
          >
            {({ processing }) => (
              <>
                <DialogHeader>
                  <DialogTitle>{t('admin.accounts.add')}</DialogTitle>
                  <DialogDescription>{t('admin.accounts.addHint')}</DialogDescription>
                </DialogHeader>
                <Field>
                  <FieldLabel>{t('admin.accounts.fullName')}</FieldLabel>
                  <Input name="fullName" autoComplete="name" />
                </Field>
                <Field>
                  <FieldLabel>{t('admin.accounts.email')}</FieldLabel>
                  <Input name="email" type="email" dir="ltr" required autoComplete="email" />
                </Field>
                <Field>
                  <FieldLabel>{t('admin.accounts.password')}</FieldLabel>
                  <Input
                    name="password"
                    type="password"
                    dir="ltr"
                    required
                    autoComplete="new-password"
                  />
                </Field>
                <Field>
                  <FieldLabel>{t('admin.accounts.passwordConfirmation')}</FieldLabel>
                  <Input
                    name="passwordConfirmation"
                    type="password"
                    dir="ltr"
                    required
                    autoComplete="new-password"
                  />
                </Field>
                <Field>
                  <FieldLabel>{t('admin.accounts.locale')}</FieldLabel>
                  <input type="hidden" name="locale" value={createLocale} />
                  <Select
                    value={createLocale}
                    onValueChange={(value) => setCreateLocale(value ?? 'en')}
                    items={[
                      { value: 'ar', label: t('admin.accounts.locales.ar') },
                      { value: 'en', label: t('admin.accounts.locales.en') },
                    ]}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ar">{t('admin.accounts.locales.ar')}</SelectItem>
                      <SelectItem value="en">{t('admin.accounts.locales.en')}</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={processing}
                    onClick={() => setCreating(false)}
                  >
                    {t('admin.accounts.cancel')}
                  </Button>
                  <Button type="submit" disabled={processing}>
                    {t('admin.accounts.save')}
                  </Button>
                </div>
              </>
            )}
          </Form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pending !== null && !reauthOpen}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pending?.action === 'suspend'
                ? t('admin.accounts.suspendTitle')
                : t('admin.accounts.restoreTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pending?.action === 'suspend'
                ? t('admin.accounts.suspendBody', { email: pending?.account.email ?? '' })
                : t('admin.accounts.restoreBody', { email: pending?.account.email ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pending ? (
            <Form
              route={
                pending.action === 'suspend' ? 'admin.accounts.suspend' : 'admin.accounts.restore'
              }
              routeParams={{ id: pending.account.id }}
              method="post"
              options={{ preserveScroll: true }}
              onSuccess={() => setPending(null)}
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('admin.accounts.cancel')}
                  </AlertDialogCancel>
                  <Button
                    type="submit"
                    variant={pending.action === 'suspend' ? 'destructive' : 'default'}
                    disabled={processing}
                  >
                    {pending.action === 'suspend'
                      ? t('admin.accounts.suspendAction')
                      : t('admin.accounts.restoreAction')}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

      <ReauthDialog
        open={reauthOpen}
        hasPasskeys={hasPasskeys}
        onOpenChange={(open) => {
          setReauthOpen(open)
          if (!open) {
            // Re-auth reloads the page props (`reauthFresh`), so a
            // still-pending action simply reopens its confirmation
            // after the reload via the fresh render; clear stale state.
            setCreating(false)
          }
        }}
      />
    </>
  )
}

InstanceAccounts.layout = [AdminLayout]
