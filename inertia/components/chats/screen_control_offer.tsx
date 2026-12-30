import { useState } from 'react'
import { usePage } from '@inertiajs/react'
import { MousePointer2, SquareTerminal } from 'lucide-react'
import ScreenControlDialog from '~/components/common/screen_control_dialog'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { useScreenControlSupport } from '~/hooks/use_screen_control_support'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

type ChatCard = NonNullable<Data.Chats.ChatMessage['card']>

/** Offers to turn on screen control (SCN-02), or files and commands (WRK-06). Only the app on the computer can. */
export default function ScreenControlOffer({ card }: { card: ChatCard }) {
  const { t } = useTranslation()
  const summary = usePage<Data.SharedProps>().props.assistantSummary
  const support = useScreenControlSupport()
  const [isAsking, setIsAsking] = useState(false)
  const isWork = card.type === 'computer_work_offer'
  const canTurnOn = support !== null && (isWork || support !== 'unsupported')
  const Icon = isWork ? SquareTerminal : MousePointer2
  const text = (key: string, params?: Record<string, string>) =>
    t(`conversations.chats.card.${isWork ? 'computerWork' : 'screenControl'}${key}`, params)

  return (
    <div
      data-slot="chat-card"
      data-card-type={card.type}
      className="flex flex-col gap-2 rounded-lg border border-border bg-background/60 px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span className="font-medium">{text('')}</span>
        {card.status === 'accepted' ? <Badge variant="success">{text('On')}</Badge> : null}
      </div>
      {card.status === 'pending' ? (
        <>
          <p>{text('Off', { device: card.title ?? '' })}</p>
          {canTurnOn ? (
            <div>
              <Button type="button" size="sm" onClick={() => setIsAsking(true)}>
                {text('TurnOn')}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{text('Where')}</p>
          )}
        </>
      ) : null}
      {canTurnOn ? (
        <ScreenControlDialog
          kind={isWork ? 'work' : 'screen'}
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
