import { useState } from 'react'
import AppIcon from '~/components/landing/app_brand_icons'
import DemoBubble from '~/components/landing/demo_bubble'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Field, FieldLabel } from '~/components/ui/field'
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'

type Step = 'pending' | 'editing' | 'approved' | 'rejected'

const PANE = 'flex min-w-0 flex-col gap-4 border-border p-5 sm:p-7'

/**
 * One request from the chat to the activity log (P017, P018), played locally:
 * nothing is sent, and "try again" returns to the first step.
 */
export default function ApprovalDemo() {
  const { t } = useTranslation()
  const [step, setStep] = useState<Step>('pending')
  const [edited, setEdited] = useState<string | null>(null)
  const draft = edited ?? t('home.demo.draft')

  const badge = {
    pending: { variant: 'brand', label: t('home.approval.pending') },
    editing: { variant: 'neutral', label: t('home.approval.editing') },
    approved: { variant: 'success', label: t('home.approval.approved') },
    rejected: { variant: 'destructive', label: t('home.approval.rejected') },
  } as const

  const lastEntry = {
    pending: t('home.demo.log.pending'),
    editing: t('home.demo.log.editing'),
    approved: t('home.demo.log.approved'),
    rejected: t('home.demo.log.rejected'),
  }
  const decided = step === 'approved' || step === 'rejected'

  return (
    <section id="try" aria-label={t('home.demo.label')} className="scroll-mt-24">
      <Card
        variant="solid"
        className="grid grid-cols-1 gap-0 rounded-2xl p-0 text-base shadow-elevation-3 lg:grid-cols-3"
      >
        <div className={PANE}>
          <div className="flex items-center gap-2">
            <AppIcon kind="telegram" className="size-6" />
            <h3 className="font-semibold">{t('home.demo.askTitle')}</h3>
          </div>
          <DemoBubble from="user">{t('home.demo.ask')}</DemoBubble>
          <DemoBubble from="assistant">{t('home.demo.reply')}</DemoBubble>
          {step === 'approved' ? (
            <DemoBubble from="assistant">{t('home.demo.afterApprove')}</DemoBubble>
          ) : null}
          {step === 'rejected' ? (
            <DemoBubble from="assistant">{t('home.demo.afterReject')}</DemoBubble>
          ) : null}
        </div>

        <div className={`${PANE} border-t lg:border-s lg:border-t-0`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{t('home.demo.approveTitle')}</h3>
            <span aria-live="polite">
              <Badge variant={badge[step].variant}>{badge[step].label}</Badge>
            </span>
          </div>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-1.5">
            <dt className="text-muted-foreground">{t('home.demo.actionLabel')}</dt>
            <dd>{t('home.demo.action')}</dd>
            <dt className="text-muted-foreground">{t('home.demo.fromLabel')}</dt>
            <dd className="flex items-center gap-2">
              <AppIcon kind="gmail" className="size-5 shrink-0" />
              {t('home.demo.from')}
            </dd>
            <dt className="text-muted-foreground">{t('home.demo.toLabel')}</dt>
            <dd>{t('home.demo.to')}</dd>
          </dl>

          {step === 'editing' ? (
            <>
              <Field>
                <FieldLabel htmlFor="landing-draft">{t('home.demo.draftLabel')}</FieldLabel>
                <Textarea
                  id="landing-draft"
                  rows={3}
                  value={draft}
                  onChange={(event) => setEdited(event.target.value)}
                />
              </Field>
              <div>
                <Button
                  type="button"
                  disabled={draft.trim() === ''}
                  onClick={() => setStep('pending')}
                >
                  {t('home.demo.saveDraft')}
                </Button>
              </div>
            </>
          ) : (
            <p className="rounded-lg bg-muted px-4 py-3.5 break-words">{draft}</p>
          )}

          {step === 'pending' ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={() => setStep('approved')}>
                {t('home.approval.approve')}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setStep('editing')}>
                {t('home.approval.edit')}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setStep('rejected')}>
                {t('home.approval.reject')}
              </Button>
            </div>
          ) : null}
          {decided ? (
            <div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setEdited(null)
                  setStep('pending')
                }}
              >
                {t('home.approval.again')}
              </Button>
            </div>
          ) : null}
        </div>

        <div className={`${PANE} border-t lg:border-s lg:border-t-0`}>
          <h3 className="font-semibold">{t('home.demo.logTitle')}</h3>
          <ol className="divide-y divide-border">
            {[
              { time: '9:02', text: t('home.demo.log.read') },
              { time: '9:03', text: t('home.demo.log.prepared') },
              { time: decided ? '9:04' : t('home.demo.log.now'), text: lastEntry[step] },
            ].map((entry) => (
              <li key={entry.text} className="flex gap-3 py-3 last:font-medium">
                <span className="w-11 shrink-0 text-sm leading-relaxed font-normal text-muted-foreground tabular-nums">
                  {entry.time}
                </span>
                <span>{entry.text}</span>
              </li>
            ))}
          </ol>
        </div>
      </Card>
    </section>
  )
}
