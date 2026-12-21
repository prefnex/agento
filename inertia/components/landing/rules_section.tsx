import SectionHeading from '~/components/landing/section_heading'
import { useTranslation } from '~/hooks/use_translation'

const LIST_ITEM = 'border-t border-border py-2.5 lg:py-3.5 lg:text-lg'

export default function RulesSection() {
  const { t } = useTranslation()

  const alone = [
    t('home.rules.alone.read'),
    t('home.rules.alone.search'),
    t('home.rules.alone.draft'),
    t('home.rules.alone.remind'),
  ]
  const approval = [
    t('home.rules.approval.send'),
    t('home.rules.approval.booking'),
    t('home.rules.approval.edit'),
    t('home.rules.approval.pay'),
    t('home.rules.approval.share'),
    t('home.rules.approval.delete'),
  ]

  return (
    <section data-scheme="dark" className="landing-rules rounded-2xl px-5 py-8 sm:p-12 lg:p-18">
      <SectionHeading title={t('home.rules.title')} />
      <div className="mt-7 grid grid-cols-1 gap-7 lg:mt-12 lg:grid-cols-5 lg:gap-16">
        <div className="lg:col-span-2">
          <h3 className="pb-3.5 text-xl font-semibold">{t('home.rules.aloneTitle')}</h3>
          <ul className="grid grid-cols-2 gap-x-4 lg:grid-cols-1">
            {alone.map((item) => (
              <li key={item} className={LIST_ITEM}>
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div className="lg:col-span-3">
          <h3 className="pb-3.5 text-xl font-semibold text-brand">
            {t('home.rules.approvalTitle')}
          </h3>
          <ul className="grid grid-cols-2 gap-x-4 lg:gap-x-8">
            {approval.map((item) => (
              <li key={item} className={LIST_ITEM}>
                {item}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-8 max-w-xl text-lg leading-relaxed text-pretty text-muted-foreground lg:mt-10">
        {t('home.rules.exact')}
      </p>
    </section>
  )
}
