import { useState } from 'react'
import { usePage } from '@inertiajs/react'
import { MousePointer2 } from 'lucide-react'
import ScreenControlDialog from '~/components/common/screen_control_dialog'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { useScreenControlSupport } from '~/hooks/use_screen_control_support'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

type ChatCard = NonNullable<Data.Chats.ChatMessage['card']>

/** Offers to turn screen control on (P026 SCN-02). Only the app on the computer can. */
export default function ScreenControlOffer({ card }: { card: ChatCard }) {
  const { t } = useTranslation()
  const summary = usePage<Data.SharedProps>().props.assistantSummary
  const support = useScreenControlSupport()
  const [isAsking, setIsAsking] = useState(false)
  const canTurnOn = support !== null && support !== 'unsupported'

  return (
    <div
      data-slot="chat-card"
      data-card-type="screen_control_offer"
      className="flex flex-col gap-2 rounded-lg border border-border bg-background/60 px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <MousePointer2 aria-hidden="true" className="size-4 shrink-0" />
        <span className="font-medium">{t('conversations.chats.card.screenControl')}</span>
        {card.status === 'accepted' ? (
          <Badge variant="success">{t('conversations.chats.card.screenControlOn')}</Badge>
        ) : null}
      </div>
      {card.status === 'pending' ? (
        <>
          <p>{t('conversations.chats.card.screenControlOff', { device: card.title ?? '' })}</p>
          {canTurnOn ? (
            <div>
              <Button type="button" size="sm" onClick={() => setIsAsking(true)}>
                {t('conversations.chats.card.screenControlTurnOn')}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t('conversations.chats.card.screenControlWhere')}
            </p>
          )}
        </>
      ) : null}
      {canTurnOn ? (
        <ScreenControlDialog
          assistant={{
            name: summary?.name || 'Agento',
            avatarPreset: summary?.avatarPreset ?? '',
          }}
          support={support}
          open={isAsking}
          onOpenChange={setIsAsking}
        />
      ) : null}
    </div>
  )
}
