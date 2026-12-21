import { useState } from 'react'
import AppIcon, { type AppIconKind } from '~/components/landing/app_brand_icons'
import ChoicePills from '~/components/landing/choice_pills'
import SectionHeading from '~/components/landing/section_heading'
import { useTranslation } from '~/hooks/use_translation'

export default function IdeasSection() {
  const { t } = useTranslation()
  const [active, setActive] = useState('work')

  const groups: {
    id: string
    name: string
    ideas: { text: string; apps: AppIconKind[] }[]
  }[] = [
    {
      id: 'work',
      name: t('home.ideas.work.name'),
      ideas: [
        { text: t('home.ideas.work.one'), apps: ['gmail'] },
        { text: t('home.ideas.work.two'), apps: ['calendar', 'gmail'] },
        { text: t('home.ideas.work.three'), apps: ['notion'] },
        { text: t('home.ideas.work.four'), apps: ['drive'] },
      ],
    },
    {
      id: 'homeLife',
      name: t('home.ideas.homeLife.name'),
      ideas: [
        { text: t('home.ideas.homeLife.one'), apps: ['reminders'] },
        { text: t('home.ideas.homeLife.two'), apps: ['vault'] },
        { text: t('home.ideas.homeLife.three'), apps: ['reminders'] },
        { text: t('home.ideas.homeLife.four'), apps: ['calendar'] },
      ],
    },
    {
      id: 'project',
      name: t('home.ideas.project.name'),
      ideas: [
        { text: t('home.ideas.project.one'), apps: ['drive'] },
        { text: t('home.ideas.project.two'), apps: ['calendar', 'gmail'] },
        { text: t('home.ideas.project.three'), apps: ['gmail'] },
        { text: t('home.ideas.project.four'), apps: ['notion'] },
      ],
    },
    {
      id: 'you',
      name: t('home.ideas.you.name'),
      ideas: [
        { text: t('home.ideas.you.one'), apps: ['tasks'] },
        { text: t('home.ideas.you.two'), apps: ['memory'] },
        { text: t('home.ideas.you.three'), apps: ['calendar'] },
        { text: t('home.ideas.you.four'), apps: ['reminders'] },
      ],
    },
  ]
  const current = groups.find((group) => group.id === active) ?? groups[0]

  return (
    <section id="ideas" className="scroll-mt-24">
      <SectionHeading title={t('home.ideas.title')} className="mb-6" />
      <ChoicePills
        label={t('home.ideas.label')}
        value={active}
        onChange={setActive}
        options={groups.map((group) => ({ value: group.id, label: group.name }))}
      />
      <ul aria-live="polite" className="grid grid-cols-1 gap-x-14 pt-4 sm:grid-cols-2 lg:pt-5">
        {current.ideas.map((idea) => (
          <li
            key={idea.text}
            className="flex min-h-16 items-center gap-4 border-b border-border py-2.5 text-lg lg:min-h-22 lg:py-4"
          >
            <span className="flex w-17 shrink-0 gap-1.5">
              {idea.apps.map((app) => (
                <AppIcon key={app} kind={app} className="size-8" />
              ))}
            </span>
            {idea.text}
          </li>
        ))}
      </ul>
    </section>
  )
}
