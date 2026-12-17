import { useState } from 'react'
import {
  Bot,
  CircleCheck,
  CircleX,
  Clock,
  RotateCcw,
  ScrollText,
  Send,
  ShieldCheck,
} from 'lucide-react'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { useTranslation } from '~/hooks/use_translation'

type ApprovalState = 'pending' | 'approved' | 'rejected'

export default function HeroPreview() {
  const { t } = useTranslation()
  const [state, setState] = useState<ApprovalState>('pending')

  return (
    <div
      data-slot="hero-preview"
      className="glass-thick flex flex-col gap-4 rounded-2xl p-5 shadow-elevation-3 sm:p-6"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
            <Bot className="size-5" aria-hidden="true" />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-semibold">{t('home.preview.assistantName')}</span>
            <span className="text-xs text-muted-foreground">{t('home.preview.assistantRole')}</span>
          </div>
        </div>
        <Badge variant="brand">
          <Send aria-hidden="true" />
          {t('home.preview.channelBadge')}
        </Badge>
      </div>

      <div className="flex flex-col gap-3">
        <div className="ms-auto max-w-[85%] rounded-2xl rounded-se-sm bg-brand-soft px-4 py-3 text-sm text-foreground">
          {t('home.preview.userMessage')}
        </div>

        <div className="me-auto max-w-[90%] rounded-2xl rounded-ss-sm bg-muted px-4 py-3 text-sm text-foreground">
          {t('home.preview.assistantReply')}
        </div>
      </div>

      <Card className="gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-brand" aria-hidden="true" />
            <span className="text-sm font-semibold">{t('home.preview.approval.title')}</span>
          </div>

          {state === 'pending' && (
            <Badge variant="brand">
              <Clock aria-hidden="true" />
              {t('home.preview.approval.statusPending')}
            </Badge>
          )}
          {state === 'approved' && (
            <Badge variant="success">
              <CircleCheck aria-hidden="true" />
              {t('home.preview.approval.statusApproved')}
            </Badge>
          )}
          {state === 'rejected' && (
            <Badge variant="destructive">
              <CircleX aria-hidden="true" />
              {t('home.preview.approval.statusRejected')}
            </Badge>
          )}
        </div>

        <p className="text-sm text-muted-foreground">{t('home.preview.approval.summary')}</p>

        {state === 'pending' ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={() => setState('approved')}>
              {t('home.preview.approval.approve')}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setState('rejected')}>
              {t('home.preview.approval.reject')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <ScrollText className="size-3.5 text-brand" aria-hidden="true" />
              {state === 'approved'
                ? t('home.preview.approval.loggedApproved')
                : t('home.preview.approval.loggedRejected')}
            </span>
            <Button type="button" variant="ghost" onClick={() => setState('pending')}>
              <RotateCcw aria-hidden="true" />
              {t('home.preview.approval.reset')}
            </Button>
          </div>
        )}
      </Card>
    </div>
  )
}
