import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Check, Copy, Loader2 } from 'lucide-react'
import AdminLayout from '~/layouts/admin'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { TelegramIcon } from '~/components/common/brand_icons'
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
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

function generateWebhookSecret(): string {
  const bytes = new Uint8Array(32)
  window.crypto.getRandomValues(bytes)
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

/**
 * Admin → Channels (K060): the instance Telegram bot token + webhook
 * secret. Both are write-only — blank means "keep the current value"
 * and nothing secret is ever rendered back, only presence/source and
 * the cached bot username. A dashboard value takes precedence over
 * the env var; clearing falls back to env.
 */
export default function ChannelsSettings({
  configured,
  hasBotToken,
  botTokenSource,
  hasWebhookSecret,
  webhookSecretSource,
  botUsername,
  connectionStatus,
  webhookUrl,
}: Data.Channels.AdminTelegramSettings) {
  const { t } = useTranslation()
  const [clearOpen, setClearOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [generatedSecret, setGeneratedSecret] = useState('')

  const copyWebhookUrl = () => {
    void navigator.clipboard
      .writeText(webhookUrl)
      .then(() => setCopied(true))
      .catch(() => undefined)
  }

  const sourceLabel = (source: 'dashboard' | 'env' | null, set: boolean) =>
    !set
      ? t('admin.channels.status.notSet')
      : source === 'dashboard'
        ? t('admin.channels.status.sourceDashboard')
        : t('admin.channels.status.sourceEnv')

  return (
    <>
      <Head title={t('admin.channels.title')} />

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <TelegramIcon className="size-8 shrink-0" />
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
              <span className="font-medium">{t('admin.channels.status.title')}</span>
              {configured ? (
                <Badge variant="success">{t('admin.channels.status.configured')}</Badge>
              ) : (
                <Badge variant="warning">{t('admin.channels.status.notConfigured')}</Badge>
              )}
              {botUsername ? (
                <span dir="ltr" className="text-sm text-muted-foreground">
                  @{botUsername}
                </span>
              ) : null}
            </div>
          </GroupedListRow>

          <GroupedListRow>
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium">{t('admin.channels.botToken.label')}</span>
              <span className="text-sm text-muted-foreground">
                {hasBotToken ? '••••' : ''} {sourceLabel(botTokenSource, hasBotToken)}
              </span>
            </div>
          </GroupedListRow>

          <GroupedListRow>
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium">{t('admin.channels.webhookSecret.label')}</span>
              <span className="text-sm text-muted-foreground">
                {hasWebhookSecret ? '••••' : ''}{' '}
                {sourceLabel(webhookSecretSource, hasWebhookSecret)}
              </span>
            </div>
          </GroupedListRow>

          <GroupedListRow>
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium">{t('admin.channels.status.connection')}</span>
              <span className="text-sm text-muted-foreground">
                {connectionStatus === 'ok'
                  ? t('admin.channels.status.connectionOk')
                  : connectionStatus === 'failed'
                    ? t('admin.channels.status.connectionFailed')
                    : t('admin.channels.status.connectionUntested')}
              </span>
            </div>
          </GroupedListRow>

          <GroupedListRow>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-sm font-medium">{t('admin.channels.webhookUrl.label')}</span>
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <span dir="ltr" className="min-w-0 truncate font-mono text-sm">
                  {webhookUrl}
                </span>
                <Button type="button" variant="secondary" size="sm" onClick={copyWebhookUrl}>
                  {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copied
                    ? t('admin.channels.webhookUrl.copied')
                    : t('admin.channels.webhookUrl.copy')}
                </Button>
              </span>
              <span className="text-sm text-muted-foreground">
                {t('admin.channels.webhookUrl.hint')}
              </span>
            </div>
          </GroupedListRow>
        </GroupedList>

        <Form route="admin.channels.update" method="patch">
          {({ errors, processing }) => {
            const allErrors = errors as Record<string, string>

            return (
              <div className="flex flex-col gap-4">
                <GroupedList title={t('admin.channels.botToken.label')}>
                  <GroupedListRow>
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
                        aria-invalid={allErrors.botToken ? 'true' : 'false'}
                        aria-describedby={allErrors.botToken ? 'botToken-error' : 'botToken-hint'}
                      />
                      <FieldDescription id="botToken-hint">
                        {t('admin.channels.botToken.hint')}
                      </FieldDescription>
                      {allErrors.botToken && (
                        <FieldError id="botToken-error">{allErrors.botToken}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>

                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="webhookSecret">
                        {t('admin.channels.webhookSecret.label')}
                      </FieldLabel>
                      <Input
                        id="webhookSecret"
                        name="webhookSecret"
                        type="password"
                        dir="ltr"
                        autoComplete="off"
                        value={generatedSecret}
                        onChange={(event) => setGeneratedSecret(event.target.value)}
                        aria-invalid={allErrors.webhookSecret ? 'true' : 'false'}
                        aria-describedby={
                          allErrors.webhookSecret ? 'webhookSecret-error' : 'webhookSecret-hint'
                        }
                      />
                      <FieldDescription id="webhookSecret-hint">
                        {t('admin.channels.webhookSecret.hint')}
                      </FieldDescription>
                      {allErrors.webhookSecret && (
                        <FieldError id="webhookSecret-error">{allErrors.webhookSecret}</FieldError>
                      )}
                    </Field>
                    <div className="flex justify-end pt-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setGeneratedSecret(generateWebhookSecret())}
                      >
                        {t('admin.channels.webhookSecret.generate')}
                      </Button>
                    </div>
                  </GroupedListRow>
                </GroupedList>

                <div className="flex justify-end">
                  <Button type="submit" disabled={processing} aria-busy={processing}>
                    {processing ? (
                      <>
                        <Loader2 className="animate-spin" />
                        {t('admin.channels.saving')}
                      </>
                    ) : (
                      t('admin.channels.save')
                    )}
                  </Button>
                </div>
              </div>
            )
          }}
        </Form>

        <Form route="admin.channels.test" method="post">
          {({ errors, processing }) => {
            const allErrors = errors as Record<string, string>

            return (
              <div className="flex flex-col gap-4">
                <GroupedList title={t('admin.channels.test.title')}>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="testBotToken">
                        {t('admin.channels.test.tokenLabel')}
                      </FieldLabel>
                      <Input
                        id="testBotToken"
                        name="botToken"
                        type="password"
                        dir="ltr"
                        autoComplete="off"
                        aria-invalid={allErrors.botToken ? 'true' : 'false'}
                        aria-describedby={
                          allErrors.botToken ? 'testBotToken-error' : 'testBotToken-hint'
                        }
                      />
                      <FieldDescription id="testBotToken-hint">
                        {t('admin.channels.test.hint')}
                      </FieldDescription>
                      {allErrors.botToken && (
                        <FieldError id="testBotToken-error">{allErrors.botToken}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                </GroupedList>

                <div className="flex justify-end">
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
                </div>
              </div>
            )
          }}
        </Form>

        <div className="flex flex-col gap-4">
          <GroupedList title={t('admin.channels.clear.title')}>
            <GroupedListRow>
              <span className="text-sm text-muted-foreground">
                {t('admin.channels.clear.hint')}
              </span>
            </GroupedListRow>
          </GroupedList>

          <div className="flex justify-end">
            <Button
              type="button"
              variant="destructive"
              disabled={!hasBotToken && !hasWebhookSecret}
              onClick={() => setClearOpen(true)}
            >
              {t('admin.channels.clear.button')}
            </Button>
          </div>
        </div>
      </div>

      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('admin.channels.clear.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('admin.channels.clear.confirmBody')}</AlertDialogDescription>
          </AlertDialogHeader>

          <Form route="admin.channels.clear" method="post">
            {({ processing }) => (
              <AlertDialogFooter>
                <AlertDialogCancel disabled={processing}>
                  {t('admin.channels.clear.cancel')}
                </AlertDialogCancel>
                <input type="hidden" name="clear" value="true" />
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={processing}
                  aria-busy={processing}
                >
                  {t('admin.channels.clear.confirm')}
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
