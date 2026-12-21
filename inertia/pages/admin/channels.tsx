import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { ChevronDown, Loader2 } from 'lucide-react'
import AdminLayout from '~/layouts/admin'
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
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

/**
 * Admin → Channels (K080): one-click Telegram connect. The bot token
 * is validated server-side, the webhook secret is generated and
 * registered automatically — this page never sees either value. An
 * env-configured bot can be tested, re-registered and rotated, but
 * only a dashboard-saved token can be disconnected here.
 */
export default function ChannelsSettings({
  configured,
  botTokenSource,
  botUsername,
  webhookUrl,
  mode,
  webhook,
  webhookError,
}: Data.Channels.AdminTelegramSettings) {
  const { t } = useTranslation()
  const [connectOpen, setConnectOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [disconnectOpen, setDisconnectOpen] = useState(false)

  const webhookErrorText =
    webhookError === 'invalid_token'
      ? t('admin.channels.webhookError.invalidToken')
      : webhookError === 'rejected'
        ? t('admin.channels.webhookError.rejected')
        : webhookError === 'network'
          ? t('admin.channels.webhookError.network')
          : null

  return (
    <>
      <Head title={t('admin.channels.title')} />

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-muted-foreground size-7 shrink-0"
            aria-hidden="true"
          >
            <path d="M21.6 4.4 2.9 11.7c-.7.3-.7 1.3 0 1.6l4.6 1.7 1.8 5.5c.2.6.9.8 1.4.4l2.6-2.1 4.6 3.4c.6.4 1.4.1 1.5-.6l3.3-15.6c.2-.9-.5-1.6-1.1-1.6Z" />
            <path d="M7.5 15 17.8 8.3" />
          </svg>
          <span className="min-w-0 flex-1">
            <PageHeader title={t('admin.channels.title')} />
          </span>
        </div>
        <p className="text-sm text-muted-foreground">{t('admin.channels.subtitle')}</p>
      </div>

      <div className="flex flex-col gap-8">
        <GroupedList title={t('admin.channels.status.title')}>
          <GroupedListRow>
            <div className="flex flex-wrap items-center gap-2">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-muted-foreground size-5 shrink-0"
                aria-hidden="true"
              >
                <path d="M21.6 4.4 2.9 11.7c-.7.3-.7 1.3 0 1.6l4.6 1.7 1.8 5.5c.2.6.9.8 1.4.4l2.6-2.1 4.6 3.4c.6.4 1.4.1 1.5-.6l3.3-15.6c.2-.9-.5-1.6-1.1-1.6Z" />
                <path d="M7.5 15 17.8 8.3" />
              </svg>
              <span className="font-medium">{t('admin.channels.telegram')}</span>
              {webhookError ? (
                <Badge variant="destructive">{t('admin.channels.status.error')}</Badge>
              ) : configured ? (
                <Badge variant="success">{t('admin.channels.status.connected')}</Badge>
              ) : (
                <Badge variant="warning">{t('admin.channels.status.notConnected')}</Badge>
              )}
              {configured && botUsername ? (
                <span dir="ltr" className="text-sm text-muted-foreground">
                  @{botUsername}
                </span>
              ) : null}
            </div>
            {!configured ? (
              <Button
                type="button"
                variant={connectOpen ? 'secondary' : 'default'}
                aria-expanded={connectOpen}
                onClick={() => setConnectOpen((open) => !open)}
              >
                {t('admin.channels.connect.button')}
                <ChevronDown
                  aria-hidden="true"
                  className={`size-4 transition-transform duration-200 ${connectOpen ? 'rotate-180' : ''}`}
                />
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-expanded={detailsOpen}
                aria-label={t('admin.channels.telegram')}
                onClick={() => setDetailsOpen((open) => !open)}
              >
                <ChevronDown
                  aria-hidden="true"
                  className={`size-4 transition-transform duration-200 ${detailsOpen ? 'rotate-180' : ''}`}
                />
              </Button>
            )}
          </GroupedListRow>

          {configured && detailsOpen ? (
            <GroupedListRow>
              <div className="flex w-full flex-col gap-5 py-1">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{t('admin.channels.mode.label')}</span>
                    <Badge variant={mode === 'webhook' ? 'brand' : 'neutral'}>
                      {mode === 'webhook'
                        ? t('admin.channels.mode.webhook')
                        : t('admin.channels.mode.polling')}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">
                      {t('admin.channels.tokenSource.label')}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {botTokenSource === 'dashboard'
                        ? t('admin.channels.status.sourceDashboard')
                        : botTokenSource === 'env'
                          ? t('admin.channels.status.sourceEnv')
                          : t('admin.channels.status.notSet')}
                    </span>
                  </div>

                  {mode === 'webhook' ? (
                    <>
                      <div className="flex min-w-0 flex-col gap-1">
                        <span className="text-sm font-medium">
                          {t('admin.channels.webhookUrl.label')}
                        </span>
                        {webhook ? (
                          <span className="flex min-w-0 flex-wrap items-center gap-2">
                            {webhook.registeredUrl ? (
                              <span dir="ltr" className="min-w-0 truncate font-mono text-sm">
                                {webhook.registeredUrl}
                              </span>
                            ) : (
                              <span className="text-sm text-muted-foreground">
                                {t('admin.channels.webhookUrl.noneRegistered')}
                              </span>
                            )}
                            {webhook.registeredUrl ? (
                              webhook.matchesAppUrl ? (
                                <Badge variant="success">
                                  {t('admin.channels.webhookUrl.matches')}
                                </Badge>
                              ) : (
                                <Badge variant="destructive">
                                  {t('admin.channels.webhookUrl.mismatch')}
                                </Badge>
                              )
                            ) : null}
                          </span>
                        ) : (
                          <span className="text-sm text-muted-foreground">
                            {t('admin.channels.webhookUrl.noneRegistered')}
                          </span>
                        )}
                        <span className="text-sm text-muted-foreground">
                          {t('admin.channels.webhookUrl.expectedLabel')}:{' '}
                          <span dir="ltr" className="font-mono text-xs">
                            {webhookUrl}
                          </span>
                        </span>
                      </div>

                      {webhook ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium">
                            {t('admin.channels.pendingUpdates')}
                          </span>
                          <span className="text-sm text-muted-foreground tabular-nums">
                            {webhook.pendingUpdateCount}
                          </span>
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </div>

                {webhookErrorText ? (
                  <Alert variant="warning">
                    <AlertTitle>{t('admin.channels.webhookError.title')}</AlertTitle>
                    <AlertDescription>{webhookErrorText}</AlertDescription>
                  </Alert>
                ) : null}

                {webhook?.lastErrorMessage ? (
                  <Alert variant="destructive">
                    <AlertTitle>{t('admin.channels.lastError.title')}</AlertTitle>
                    <AlertDescription>
                      {webhook.lastErrorMessage}
                      {webhook.lastErrorAt ? (
                        <>
                          {' '}
                          <span dir="ltr">({webhook.lastErrorAt})</span>
                        </>
                      ) : null}
                    </AlertDescription>
                  </Alert>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                  <Form route="admin.channels.test" method="post">
                    {({ processing }) => (
                      <Button
                        type="submit"
                        variant="secondary"
                        disabled={processing}
                        aria-busy={processing}
                      >
                        {processing ? (
                          <>
                            <Loader2 className="animate-spin" />
                            {t('admin.channels.test.testing')}
                          </>
                        ) : (
                          t('admin.channels.test.button')
                        )}
                      </Button>
                    )}
                  </Form>

                  {mode === 'webhook' ? (
                    <Form route="admin.channels.reregister" method="post">
                      {({ processing }) => (
                        <Button
                          type="submit"
                          variant="secondary"
                          disabled={processing}
                          aria-busy={processing}
                        >
                          {processing ? (
                            <>
                              <Loader2 className="animate-spin" />
                              {t('admin.channels.reregister.registering')}
                            </>
                          ) : (
                            t('admin.channels.reregister.button')
                          )}
                        </Button>
                      )}
                    </Form>
                  ) : null}

                  <Form route="admin.channels.rotateSecret" method="post">
                    {({ processing }) => (
                      <Button
                        type="submit"
                        variant="secondary"
                        disabled={processing}
                        aria-busy={processing}
                      >
                        {processing ? (
                          <>
                            <Loader2 className="animate-spin" />
                            {t('admin.channels.rotateSecret.rotating')}
                          </>
                        ) : (
                          t('admin.channels.rotateSecret.button')
                        )}
                      </Button>
                    )}
                  </Form>

                  {botTokenSource === 'dashboard' ? (
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => setDisconnectOpen(true)}
                    >
                      {t('admin.channels.disconnect.button')}
                    </Button>
                  ) : null}
                </div>
              </div>
            </GroupedListRow>
          ) : null}

          {!configured && connectOpen ? (
            <GroupedListRow>
              <div className="flex w-full flex-col gap-5 py-1">
                <div className="flex flex-col gap-2">
                  <p className="text-sm font-medium">{t('admin.channels.connect.dialogTitle')}</p>
                  <ol className="flex flex-col gap-1.5 list-decimal ps-5 text-sm text-muted-foreground">
                    <li>{t('admin.channels.connect.step1')}</li>
                    <li>{t('admin.channels.connect.step2')}</li>
                    <li>{t('admin.channels.connect.step3')}</li>
                  </ol>
                </div>

                <Form
                  route="admin.channels.connect"
                  method="post"
                  onSuccess={() => setConnectOpen(false)}
                >
                  {({ errors, processing }) => {
                    const allErrors = errors as Record<string, string>

                    return (
                      <div className="flex flex-col gap-4">
                        <Field>
                          <FieldLabel htmlFor="botToken">
                            {t('admin.channels.botToken.label')}
                          </FieldLabel>
                          <Input
                            id="botToken"
                            name="botToken"
                            type="password"
                            dir="ltr"
                            autoComplete="off"
                            autoFocus
                            aria-invalid={allErrors.botToken ? 'true' : 'false'}
                            aria-describedby={
                              allErrors.botToken ? 'botToken-error' : 'botToken-hint'
                            }
                          />
                          <FieldDescription id="botToken-hint">
                            {t('admin.channels.botToken.hint')}
                          </FieldDescription>
                          {allErrors.botToken && (
                            <FieldError id="botToken-error">{allErrors.botToken}</FieldError>
                          )}
                        </Field>

                        <div className="flex items-center justify-end gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={processing}
                            onClick={() => setConnectOpen(false)}
                          >
                            {t('admin.channels.connect.cancel')}
                          </Button>
                          <Button type="submit" disabled={processing} aria-busy={processing}>
                            {processing ? (
                              <>
                                <Loader2 className="animate-spin" />
                                {t('admin.channels.connect.submitting')}
                              </>
                            ) : (
                              t('admin.channels.connect.button')
                            )}
                          </Button>
                        </div>
                      </div>
                    )
                  }}
                </Form>
              </div>
            </GroupedListRow>
          ) : null}
        </GroupedList>
      </div>

      <AlertDialog open={disconnectOpen} onOpenChange={setDisconnectOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('admin.channels.disconnect.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('admin.channels.disconnect.confirmBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <Form
            route="admin.channels.disconnect"
            method="post"
            onSuccess={() => setDisconnectOpen(false)}
          >
            {({ processing }) => (
              <AlertDialogFooter>
                <AlertDialogCancel disabled={processing}>
                  {t('admin.channels.disconnect.cancel')}
                </AlertDialogCancel>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={processing}
                  aria-busy={processing}
                >
                  {t('admin.channels.disconnect.confirm')}
                </Button>
              </AlertDialogFooter>
            )}
          </Form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

ChannelsSettings.layout = [AdminLayout]
