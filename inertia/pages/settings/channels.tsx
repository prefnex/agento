import { useEffect, useState } from 'react'
import { router, usePoll } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Check, Copy, ExternalLink, Loader2, RefreshCw } from 'lucide-react'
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
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import type { Data } from '@generated/data'

/**
 * Settings → Channels (K060): the owner's linked channel identities
 * and the Telegram link flow — generate a code, send `/start <code>`
 * to the bot, unlink any time. Moved verbatim from the account
 * section (K035 service/endpoints unchanged); data rides the shared
 * `settingsData` prop with the other sections.
 */
export default function ChannelsSettings({
  linkedIdentities = [],
  telegramIdentity = null,
  telegramBotUsername = null,
  telegramLinkCode = null,
}: Data.Channels.ChannelSettings) {
  const { t, locale } = useTranslation()
  const isAr = locale === 'ar'
  const [unlinkId, setUnlinkId] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<'code' | 'command' | null>(null)

  const copyText = (text: string, key: 'code' | 'command') => {
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedKey(key)
        window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000)
      })
      .catch(() => undefined)
  }

  // K035: the link code lives 10 minutes; tick the countdown down to the
  // server-stamped expiry so the page can offer regeneration in place.
  const [remainingSeconds, setRemainingSeconds] = useState(() =>
    telegramLinkCode
      ? Math.max(
          0,
          Math.floor((new Date(telegramLinkCode.expiresAt).getTime() - Date.now()) / 1000)
        )
      : 0
  )
  useEffect(() => {
    if (!telegramLinkCode) {
      return
    }
    const expiresAtMs = new Date(telegramLinkCode.expiresAt).getTime()
    const tick = () =>
      setRemainingSeconds(Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000)))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [telegramLinkCode])
  const countdown =
    remainingSeconds > 0
      ? `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(remainingSeconds % 60).padStart(2, '0')}`
      : null

  // T104 WEB-13: automatically check link status every 5s while waiting
  // for the user to tap Start in Telegram (stops once linked or expired).
  const isWaitingForLink = !telegramIdentity && Boolean(telegramLinkCode) && Boolean(countdown)
  usePoll(
    5000,
    { only: ['settingsData', 'linkedIdentities', 'telegramIdentity'] },
    { autoStart: isWaitingForLink }
  )

  const deepLinkUrl =
    telegramBotUsername && telegramLinkCode
      ? `https://t.me/${telegramBotUsername}?start=${encodeURIComponent(telegramLinkCode.code)}`
      : null

  return (
    <>
      <div className="flex flex-col gap-2">
        <PageHeader title={t('settings.channels.title')} />
        <p className="text-sm text-muted-foreground">{t('settings.channels.description')}</p>
      </div>

      <div className="flex flex-col gap-6">
        <GroupedList
          title={
            <span className="flex items-center gap-2">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-muted-foreground size-4.5 shrink-0"
                aria-hidden="true"
              >
                <path d="M21.6 4.4 2.9 11.7c-.7.3-.7 1.3 0 1.6l4.6 1.7 1.8 5.5c.2.6.9.8 1.4.4l2.6-2.1 4.6 3.4c.6.4 1.4.1 1.5-.6l3.3-15.6c.2-.9-.5-1.6-1.1-1.6Z" />
                <path d="M7.5 15 17.8 8.3" />
              </svg>
              {t('settings.channels.telegram.title')}
            </span>
          }
        >
          {linkedIdentities.length > 0 ? (
            linkedIdentities.map((identity) => (
              <GroupedListRow key={identity.id}>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {identity.displayName?.trim() ||
                          t('settings.channels.telegram.unknownName')}
                      </span>
                      <Badge variant="success">{t('settings.channels.telegram.linked')}</Badge>
                      <span className="text-sm text-muted-foreground">
                        {identity.channel === 'telegram'
                          ? t('settings.channels.kinds.telegram')
                          : identity.channel}
                      </span>
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {t('settings.channels.telegram.linkedOn', {
                        date: formatDate(identity.linkedAt, locale),
                      })}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => setUnlinkId(identity.id)}
                  >
                    {t('settings.channels.telegram.unlink')}
                  </Button>
                </div>
              </GroupedListRow>
            ))
          ) : telegramLinkCode ? (
            <GroupedListRow>
              <div className="flex w-full flex-col gap-4 py-1">
                {/* Primary one-tap deep link row */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-semibold text-foreground">
                      {isAr ? 'اربط حسابك في خطوة واحدة' : 'Link your account in one tap'}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {telegramBotUsername
                        ? isAr
                          ? `افتح @${telegramBotUsername} واضغط بدء (Start) لإرسال الرمز تلقائياً.`
                          : `Open @${telegramBotUsername} and tap Start — the code is sent automatically.`
                        : t('settings.channels.telegram.codeHint')}
                    </span>
                  </div>
                  {countdown ? (
                    <Badge variant="neutral" className="tabular-nums">
                      {t('settings.channels.telegram.expiresIn', { time: countdown })}
                    </Badge>
                  ) : (
                    <Badge variant="warning">{t('settings.channels.telegram.expired')}</Badge>
                  )}
                </div>

                {/* One-tap Telegram deep link action */}
                {deepLinkUrl && countdown ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={deepLinkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="bg-brand text-brand-foreground inline-flex h-10 items-center justify-center gap-2 rounded-pill px-5 text-sm font-medium transition-opacity hover:opacity-90"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="size-4 shrink-0"
                        aria-hidden="true"
                      >
                        <path d="M21.6 4.4 2.9 11.7c-.7.3-.7 1.3 0 1.6l4.6 1.7 1.8 5.5c.2.6.9.8 1.4.4l2.6-2.1 4.6 3.4c.6.4 1.4.1 1.5-.6l3.3-15.6c.2-.9-.5-1.6-1.1-1.6Z" />
                        <path d="M7.5 15 17.8 8.3" />
                      </svg>
                      <span>
                        {telegramBotUsername
                          ? isAr
                            ? `فتح @${telegramBotUsername}`
                            : `Open @${telegramBotUsername}`
                          : t('settings.channels.telegram.openBot')}
                      </span>
                      <ExternalLink className="size-3.5 opacity-80" aria-hidden="true" />
                    </a>

                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => router.reload()}
                    >
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      <span>{t('settings.channels.telegram.refresh')}</span>
                    </Button>
                  </div>
                ) : null}

                {/* Subtle manual copy box */}
                <div className="bg-muted/50 border-border/50 flex flex-col gap-2 rounded-xl border px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {isAr ? 'أو أرسل هذا الأمر يدوياً:' : 'Or send this command manually:'}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(`/start ${telegramLinkCode.code}`, 'command')}
                      className="text-brand inline-flex items-center gap-1 text-xs font-medium hover:underline"
                    >
                      {copiedKey === 'command' ? (
                        <>
                          <Check className="size-3.5" aria-hidden="true" />
                          <span>{isAr ? 'تم النسخ' : 'Copied'}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="size-3.5" aria-hidden="true" />
                          <span>{isAr ? 'نسخ' : 'Copy'}</span>
                        </>
                      )}
                    </button>
                  </div>
                  <code
                    dir="ltr"
                    className="text-foreground text-start font-mono text-[13px] break-all"
                  >
                    /start {telegramLinkCode.code}
                  </code>
                </div>

                {/* Live auto-check status indicator */}
                {isWaitingForLink ? (
                  <div className="text-muted-foreground flex items-center gap-2 text-xs">
                    <span className="relative flex size-2" aria-hidden="true">
                      <span className="bg-brand absolute inline-flex size-full animate-ping rounded-full opacity-60" />
                      <span className="bg-brand relative inline-flex size-2 rounded-full" />
                    </span>
                    <span>
                      {isAr
                        ? 'بانتظار الضغط على بدء في تيليجرام — سيتم التحديث تلقائياً.'
                        : 'Waiting for you to tap Start in Telegram — updates automatically.'}
                    </span>
                  </div>
                ) : null}
              </div>
            </GroupedListRow>
          ) : (
            <GroupedListRow>
              <span className="text-sm text-muted-foreground">
                {t('settings.channels.telegram.hint')}
              </span>
            </GroupedListRow>
          )}
        </GroupedList>

        <div className="flex flex-wrap justify-end gap-2">
          {telegramIdentity ? null : telegramLinkCode && countdown ? null : telegramLinkCode ? (
            <Form route="settings.channels.telegram.linkCode">
              {({ processing }) => (
                <Button type="submit" disabled={processing}>
                  {processing
                    ? t('settings.channels.telegram.linking')
                    : t('settings.channels.telegram.regenerate')}
                </Button>
              )}
            </Form>
          ) : (
            <Form route="settings.channels.telegram.linkCode">
              {({ processing }) => (
                <Button type="submit" disabled={processing} aria-busy={processing}>
                  {processing ? (
                    <>
                      <Loader2 className="animate-spin" />
                      {t('settings.channels.telegram.linking')}
                    </>
                  ) : (
                    t('settings.channels.telegram.link')
                  )}
                </Button>
              )}
            </Form>
          )}
        </div>
      </div>

      <AlertDialog open={unlinkId !== null} onOpenChange={(open) => !open && setUnlinkId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.channels.telegram.unlinkTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.channels.telegram.unlinkBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {unlinkId ? (
            <Form
              route="settings.channels.telegram.destroy"
              routeParams={{ id: unlinkId }}
              method="delete"
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('settings.channels.telegram.cancel')}
                  </AlertDialogCancel>
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={processing}
                    aria-busy={processing}
                  >
                    {t('settings.channels.telegram.unlinkConfirm')}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
