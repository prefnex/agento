import { useState } from 'react'
import { useRouter } from '@adonisjs/inertia/react'
import { AudioLines, Pencil } from 'lucide-react'
import { ASSISTANT_FILES, HeadOverSheet } from '~/components/assistant/assistant_files'
import { useTranslation } from '~/hooks/use_translation'
import { isolate } from '~/lib/i18n'
import { cn } from '~/lib/utils'

const WAYS_TO_MEET = [
  { choice: 'writing', Icon: Pencil },
  { choice: 'voice', Icon: AudioLines },
] as const
type Choice = (typeof WAYS_TO_MEET)[number]['choice'] | 'about' | 'work'

const PLAIN_CHOICE = cn(
  'hover:bg-muted focus-visible:ring-ring min-h-13 flex-1 px-2 text-sm font-medium transition-colors outline-none',
  'focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-50 sm:text-base'
)

/** How to begin with the assistant: his head is still empty, and the user fills it (ACC-47). */
export default function Welcome({
  name,
  avatarPreset,
  canMeet,
  voiceAvailable,
  onBack,
  onChosen,
}: {
  name: string
  avatarPreset: string
  /** The admin lets users write the assistant's documents (ACC-24). */
  canMeet: boolean
  voiceAvailable: boolean
  /** Opened again later, from his panel. Missing the first time. */
  onBack?: () => void
  onChosen: (choice: Choice) => void
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const [isBusy, setIsBusy] = useState(false)
  const ways = canMeet
    ? WAYS_TO_MEET.filter(({ choice }) => choice !== 'voice' || voiceAvailable)
    : []

  const choose = (choice: Choice) => {
    setIsBusy(true)
    router.post(
      { route: 'assistant.welcome.store' },
      { choice },
      {
        preserveScroll: true,
        preserveState: true,
        onSuccess: () => onChosen(choice),
        onFinish: () => setIsBusy(false),
      }
    )
  }

  return (
    <section className="flex flex-1 flex-col justify-center" aria-labelledby="welcome-title">
      <HeadOverSheet
        avatarPreset={avatarPreset}
        size={300}
        written={onBack ? ASSISTANT_FILES : []}
        className="max-sm:[zoom:0.65]"
      />
      <div className="bg-card border-border shadow-elevation-3 relative overflow-hidden rounded-2xl border">
        <div className="flex flex-col gap-1 px-5 pt-6 pb-5 text-center">
          <h2 id="welcome-title" className="text-2xl font-semibold">
            {t('conversations.welcome.title', { name: isolate(name) })}
          </h2>
          <p className="text-muted-foreground">
            {t(`conversations.welcome.${onBack ? 'again' : canMeet ? 'text' : 'textClosed'}`)}
          </p>
        </div>
        {ways.length > 0 ? (
          <div className={cn('grid gap-2 px-3 pb-3', ways.length > 1 && 'sm:grid-cols-2')}>
            {ways.map(({ choice, Icon }) => (
              <button
                key={choice}
                type="button"
                disabled={isBusy}
                onClick={() => choose(choice)}
                className="bg-brand-soft hover:bg-brand/20 focus-visible:ring-ring flex items-center gap-3.5 rounded-xl px-4 py-3.5 text-start transition-colors outline-none focus-visible:ring-2 disabled:opacity-50 sm:px-5 sm:py-4.5"
              >
                <Icon className="text-brand size-7 shrink-0" aria-hidden="true" />
                <span className="flex flex-col">
                  <span className="font-semibold sm:text-lg">
                    {t(`conversations.welcome.${choice}.title`)}
                  </span>
                  <span className="text-muted-foreground text-sm">
                    {t(`conversations.welcome.${choice}.hint`)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="border-border divide-border flex divide-x border-t">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => choose('about')}
            className={PLAIN_CHOICE}
          >
            {t('conversations.welcome.about')}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onBack ?? (() => choose('work'))}
            className={PLAIN_CHOICE}
          >
            {t(`conversations.welcome.${onBack ? 'back' : 'work'}`)}
          </button>
        </div>
      </div>
    </section>
  )
}
