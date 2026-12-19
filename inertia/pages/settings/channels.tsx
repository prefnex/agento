import { useEffect, useState } from 'react'
import { router } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Loader2 } from 'lucide-react'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import { TelegramIcon } from '~/components/common/brand_icons'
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
  const [unlinkId, setUnlinkId] = useState<string | null>(null)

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
              <TelegramIcon className="size-5 shrink-0" />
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
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">
                  {t('settings.channels.telegram.codeLabel')}
                </span>
                <span dir="ltr" className="text-start font-mono text-2xl tracking-widest">
                  {telegramLinkCode.code}
                </span>
                <span className="text-sm text-muted-foreground">
                  {telegramBotUsername
                    ? t('settings.channels.telegram.codeHintWithBot', {
                        bot: `@${telegramBotUsername}`,
                      })
                    : t('settings.channels.telegram.codeHint')}
                </span>
                <span dir="ltr" className="text-start font-mono text-sm">
                  /start {telegramLinkCode.code}
                </span>
                {countdown ? (
                  <span className="text-sm text-muted-foreground">
                    {t('settings.channels.telegram.expiresIn', { time: countdown })}
                  </span>
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {t('settings.channels.telegram.expired')}
                  </span>
                )}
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
          {telegramIdentity ? null : telegramLinkCode ? (
            countdown ? (
              <>
                {telegramBotUsername ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      window.open(
                        `https://t.me/${telegramBotUsername}?start=${telegramLinkCode.code}`,
                        '_blank',
                        'noopener,noreferrer'
                      )
                    }
                  >
                    {t('settings.channels.telegram.openBot')}
                  </Button>
                ) : null}
                <Button type="button" variant="secondary" onClick={() => router.reload()}>
                  {t('settings.channels.telegram.refresh')}
                </Button>
              </>
            ) : (
              <Form route="settings.channels.telegram.linkCode">
                {({ processing }) => (
                  <Button type="submit" disabled={processing}>
                    {processing
                      ? t('settings.channels.telegram.linking')
                      : t('settings.channels.telegram.regenerate')}
                  </Button>
                )}
              </Form>
            )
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
