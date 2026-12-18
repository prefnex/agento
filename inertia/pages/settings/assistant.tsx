import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import AppLayout from '~/layouts/app'
import SettingsShell from '~/components/common/settings_shell'
import { PresetPicker } from '~/components/common/segmented'
import AvatarBuilder from '~/components/assistant/avatar_builder'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { Button } from '~/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

export default function AssistantSettings({
  profile,
  personalityPresets,
  stylePresets,
  allowCustomDescription,
  maxCustomDescriptionLength,
}: Data.Personalization.AssistantProfile) {
  const { t } = useTranslation()
  const [personalityPresetId, setPersonalityPresetId] = useState(profile.personalityPresetId ?? '')
  const [stylePresetId, setStylePresetId] = useState(profile.stylePresetId ?? '')
  const [customDescription, setCustomDescription] = useState(profile.customDescription)

  return (
    <>
      <Head title={t('settings.assistant.title')} />

      <SettingsShell>
        <PageHeader title={t('settings.assistant.title')} />

        <Form route="settings.assistant.update">
          {({ errors, processing }) => (
            <div className="flex flex-col gap-6">
              <GroupedList title={t('settings.assistant.avatar.title')}>
                <GroupedListRow className="flex-col items-stretch">
                  <AvatarBuilder name="avatarPreset" value={profile.avatarPreset} />
                  {errors.avatarPreset && (
                    <FieldError id="avatarPreset-error">{errors.avatarPreset}</FieldError>
                  )}
                </GroupedListRow>
              </GroupedList>

              <GroupedList title={t('settings.assistant.title')}>
                <GroupedListRow>
                  <Field>
                    <FieldLabel htmlFor="assistantName">
                      {t('settings.assistant.name.label')}
                    </FieldLabel>
                    <Input
                      id="assistantName"
                      name="assistantName"
                      type="text"
                      dir="auto"
                      defaultValue={profile.assistantName}
                      aria-invalid={errors.assistantName ? 'true' : 'false'}
                      aria-describedby={errors.assistantName ? 'assistantName-error' : undefined}
                    />
                    {errors.assistantName && (
                      <FieldError id="assistantName-error">{errors.assistantName}</FieldError>
                    )}
                  </Field>
                </GroupedListRow>

                <GroupedListRow>
                  <PresetPicker
                    id="personalityPresetId"
                    name="personalityPresetId"
                    label={t('settings.assistant.personality.label')}
                    value={personalityPresetId}
                    onChange={setPersonalityPresetId}
                    options={personalityPresets}
                    noneLabel={t('settings.assistant.noPreset')}
                  />
                </GroupedListRow>

                <GroupedListRow>
                  <PresetPicker
                    id="stylePresetId"
                    name="stylePresetId"
                    label={t('settings.assistant.style.label')}
                    value={stylePresetId}
                    onChange={setStylePresetId}
                    options={stylePresets}
                    noneLabel={t('settings.assistant.noPreset')}
                  />
                </GroupedListRow>

                {allowCustomDescription ? (
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="customDescription">
                        {t('settings.assistant.description.label')}
                      </FieldLabel>
                      <FieldDescription>
                        {t('settings.assistant.description.hint')}
                      </FieldDescription>
                      <Textarea
                        id="customDescription"
                        name="customDescription"
                        dir="auto"
                        value={customDescription}
                        onChange={(event) => setCustomDescription(event.target.value)}
                        aria-invalid={errors.customDescription ? 'true' : 'false'}
                        aria-describedby={
                          errors.customDescription
                            ? 'customDescription-error'
                            : 'customDescription-counter'
                        }
                      />
                      <div className="flex items-center justify-between gap-4">
                        {errors.customDescription ? (
                          <FieldError id="customDescription-error">
                            {errors.customDescription}
                          </FieldError>
                        ) : (
                          <span />
                        )}
                        <span
                          id="customDescription-counter"
                          aria-live="polite"
                          className="text-xs text-muted-foreground"
                        >
                          {customDescription.length} / {maxCustomDescriptionLength}
                        </span>
                      </div>
                    </Field>
                  </GroupedListRow>
                ) : profile.customDescription ? (
                  <GroupedListRow>
                    <div className="flex flex-col gap-1">
                      <span className="text-sm font-medium">
                        {t('settings.assistant.description.label')}
                      </span>
                      <p dir="auto" className="text-base text-muted-foreground">
                        {profile.customDescription}
                      </p>
                    </div>
                  </GroupedListRow>
                ) : null}
              </GroupedList>

              <div className="flex justify-end">
                <Button type="submit" disabled={processing} aria-busy={processing}>
                  {t('settings.assistant.save')}
                </Button>
              </div>
            </div>
          )}
        </Form>
      </SettingsShell>
    </>
  )
}

AssistantSettings.layout = [AppLayout]
