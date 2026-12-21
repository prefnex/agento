import AssistantSphere from '~/components/landing/assistant_sphere'
import SectionHeading from '~/components/landing/section_heading'
import StartLink, { useVisitor } from '~/components/landing/start_link'
import { useTranslation } from '~/hooks/use_translation'

export default function ClosingSection() {
  const { t } = useTranslation()
  const { signedIn, registrationOpen } = useVisitor()

  return (
    <section className="landing-closing flex items-center rounded-2xl pt-42 sm:min-h-105 sm:pt-0">
      <div className="relative z-10 flex w-full flex-col items-start gap-5 px-5 pt-6 pb-7 sm:w-3/5 sm:p-14">
        {signedIn ? (
          <SectionHeading title={t('home.closing.signedInTitle')}>
            {t('home.closing.signedInText')}
          </SectionHeading>
        ) : (
          <SectionHeading title={t('home.closing.title')}>
            {registrationOpen ? t('home.closing.text') : t('home.closing.closedText')}
          </SectionHeading>
        )}
        <StartLink size="lg" />
      </div>
      <div className="landing-closing-art">
        <AssistantSphere />
      </div>
    </section>
  )
}
