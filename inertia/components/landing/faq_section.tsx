import { ChevronDown } from 'lucide-react'
import SectionHeading from '~/components/landing/section_heading'
import { useTranslation } from '~/hooks/use_translation'

export default function FaqSection() {
  const { t } = useTranslation()

  const questions = [
    { question: t('home.faq.app.question'), answer: t('home.faq.app.answer') },
    { question: t('home.faq.expiry.question'), answer: t('home.faq.expiry.answer') },
    { question: t('home.faq.wait.question'), answer: t('home.faq.wait.answer') },
    { question: t('home.faq.language.question'), answer: t('home.faq.language.answer') },
  ]

  return (
    <section id="faq" className="grid scroll-mt-24 grid-cols-1 gap-7 lg:grid-cols-5 lg:gap-14">
      <SectionHeading title={t('home.faq.title')} className="lg:col-span-2" />
      <div className="divide-y divide-border border-y border-border lg:col-span-3">
        {questions.map(({ question, answer }, index) => (
          <details key={question} open={index === 0} className="group">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-sm text-lg font-medium lg:min-h-16 [&::-webkit-details-marker]:hidden">
              {question}
              <ChevronDown
                className="size-5 shrink-0 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <p className="max-w-xl pb-5 text-pretty text-muted-foreground">{answer}</p>
          </details>
        ))}
      </div>
    </section>
  )
}
