import { Head } from '@inertiajs/react'
import ApprovalDemo from '~/components/landing/approval_demo'
import AsksSection from '~/components/landing/asks_section'
import ChannelsSection from '~/components/landing/channels_section'
import ClosingSection from '~/components/landing/closing_section'
import FaqSection from '~/components/landing/faq_section'
import Hero from '~/components/landing/hero'
import IdeasSection from '~/components/landing/ideas_section'
import MemorySection from '~/components/landing/memory_section'
import RulesSection from '~/components/landing/rules_section'
import SectionHeading from '~/components/landing/section_heading'
import ServicesSection from '~/components/landing/services_section'
import PublicLayout from '~/layouts/public'
import { useTranslation } from '~/hooks/use_translation'

export default function Home() {
  const { t } = useTranslation()

  return (
    <>
      <Head title={t('home.title')} />

      <Hero />

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-16 px-4 pb-8 sm:px-6 lg:gap-32 lg:pb-24">
        <ApprovalDemo />
        <AsksSection />
        <ServicesSection />
        <RulesSection />
        <MemorySection />
        <ChannelsSection />
        <IdeasSection />
        <section>
          <SectionHeading
            title={t('home.openSource.title')}
            className="lg:grid lg:grid-cols-2 lg:gap-18"
          >
            {t('home.openSource.text')}
          </SectionHeading>
        </section>
        <FaqSection />
        <ClosingSection />
      </div>
    </>
  )
}

Home.layout = [PublicLayout]
