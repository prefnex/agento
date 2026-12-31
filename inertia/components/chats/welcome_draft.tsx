import { useState } from 'react'
import { Form } from '@adonisjs/inertia/react'
import {
  ASSISTANT_FILES,
  FileShape,
  HeadOverSheet,
  fileName,
  type AssistantFile,
} from '~/components/assistant/assistant_files'
import MessageMarkdown from '~/components/chats/message_markdown'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'
import { isolate } from '~/lib/i18n'
import type { Data } from '@generated/data'

type ChatCard = NonNullable<Data.Chats.ChatMessage['card']>

const DRAFTED = ['soul', 'style'] as const satisfies readonly AssistantFile[]

/** The first SOUL and STYLE. They go into the assistant's head only when the user saves them (ACC-47). */
export default function WelcomeDraft({
  card,
  name,
  avatarPreset,
}: {
  card: ChatCard
  name: string
  avatarPreset: string
}) {
  const { t } = useTranslation()
  const [isEditing, setIsEditing] = useState(false)
  const isSaved = card.status === 'saved'
  const texts = new Map(card.items?.map(({ kind, label }) => [kind, label]))

  if (!card.id || texts.size === 0) {
    return (
      <p className="text-muted-foreground text-sm">{t('conversations.welcome.draft.replaced')}</p>
    )
  }

  return (
    <div data-slot="chat-card" data-card-type={card.type} className="w-full">
      <HeadOverSheet
        avatarPreset={avatarPreset}
        size={220}
        written={isSaved ? ASSISTANT_FILES : DRAFTED}
      />
      <Form
        route="assistant.welcome.saveDraft"
        routeParams={{ id: card.id }}
        method="post"
        options={{ preserveScroll: true }}
        onSuccess={() => setIsEditing(false)}
        className="bg-card border-border shadow-elevation-1 relative overflow-hidden rounded-2xl border"
      >
        {({ errors, processing }) => (
          <>
            <div className="divide-border grid divide-y sm:grid-cols-2 sm:divide-x sm:divide-y-0">
              {DRAFTED.map((file) => (
                <section key={file} className="flex min-w-0 flex-col gap-2 px-6 py-5">
                  <h3 className="flex items-center gap-2.5 text-sm font-semibold tracking-wider">
                    <FileShape file={file} className="text-brand size-5" />
                    <bdi>{fileName(file)}</bdi>
                  </h3>
                  {isEditing ? (
                    <Textarea
                      name={file}
                      defaultValue={texts.get(file)}
                      rows={7}
                      dir="auto"
                      required
                      aria-label={fileName(file)}
                      aria-invalid={Boolean(errors[file])}
                    />
                  ) : (
                    <div className="[&_li]:marker:text-brand flex flex-col gap-2">
                      <MessageMarkdown text={texts.get(file) ?? ''} />
                      <input type="hidden" name={file} value={texts.get(file) ?? ''} />
                    </div>
                  )}
                  {errors[file] ? (
                    <p role="alert" className="text-destructive text-sm">
                      {errors[file]}
                    </p>
                  ) : null}
                </section>
              ))}
            </div>
            <div className="border-border flex flex-wrap items-center gap-2 border-t px-4 py-3">
              {isSaved ? (
                <Badge variant="success">{t('conversations.welcome.draft.saved')}</Badge>
              ) : (
                <>
                  <Button type="submit" disabled={processing}>
                    {t('conversations.welcome.draft.save')}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={processing}
                    onClick={() => setIsEditing(!isEditing)}
                  >
                    {t(`conversations.welcome.draft.${isEditing ? 'cancel' : 'edit'}`)}
                  </Button>
                </>
              )}
              <span className="text-muted-foreground text-sm sm:ms-auto">
                {t(`conversations.welcome.draft.${isSaved ? 'savedHint' : 'hint'}`, {
                  name: isolate(name),
                })}
              </span>
            </div>
          </>
        )}
      </Form>
    </div>
  )
}
