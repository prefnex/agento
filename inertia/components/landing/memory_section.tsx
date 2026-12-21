import { useState } from 'react'
import SectionHeading from '~/components/landing/section_heading'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { useTranslation } from '~/hooks/use_translation'

export default function MemorySection() {
  const { t } = useTranslation()
  const [forgotten, setForgotten] = useState<string[]>([])

  const memories = [
    { id: 'meetings', text: t('home.memory.one'), kind: t('home.memory.oneKind') },
    { id: 'birthday', text: t('home.memory.two'), kind: t('home.memory.twoKind') },
    { id: 'passport', text: t('home.memory.three'), kind: t('home.memory.threeKind') },
  ].filter((memory) => !forgotten.includes(memory.id))

  const facts = [
    { title: t('home.memory.facts.private'), text: t('home.memory.facts.privateText') },
    { title: t('home.memory.facts.vault'), text: t('home.memory.facts.vaultText') },
    { title: t('home.memory.facts.readOnly'), text: t('home.memory.facts.readOnlyText') },
  ]

  return (
    <section className="grid grid-cols-1 items-center gap-8 lg:grid-cols-2 lg:gap-18">
      <Card variant="solid" className="order-2 gap-0 p-0 text-base lg:order-1">
        <h3 className="px-5 pt-5 pb-3 text-lg font-semibold sm:px-6">
          {t('home.memory.cardTitle')}
        </h3>
        <ul aria-live="polite">
          {memories.map((memory) => (
            <li
              key={memory.id}
              className="flex items-center gap-4 border-b border-border px-5 py-4 sm:px-6"
            >
              <div className="min-w-0 flex-1">
                <p className="text-lg">{memory.text}</p>
                <p className="text-sm text-muted-foreground">{memory.kind}</p>
              </div>
              <Button
                type="button"
                variant="secondary"
                aria-label={t('home.memory.forgetItem', { memory: memory.text })}
                onClick={() => setForgotten((ids) => [...ids, memory.id])}
              >
                {t('home.memory.forget')}
              </Button>
            </li>
          ))}
          {memories.length === 0 ? (
            <li className="px-5 pt-6 pb-2 text-muted-foreground sm:px-6">
              {t('home.memory.empty')}
            </li>
          ) : null}
        </ul>
        <div className="flex min-h-19 items-center px-5 py-4 sm:px-6">
          {forgotten.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('home.memory.hint')}</p>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setForgotten([])}>
              {t('home.memory.restore')}
            </Button>
          )}
        </div>
      </Card>

      <div className="order-1 lg:order-2">
        <SectionHeading title={t('home.memory.title')} />
        <dl className="mt-6 lg:mt-7">
          {facts.map((fact) => (
            <div key={fact.title} className="border-t border-border py-4 lg:py-5">
              <dt className="text-lg font-semibold">{fact.title}</dt>
              <dd className="text-muted-foreground">{fact.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
