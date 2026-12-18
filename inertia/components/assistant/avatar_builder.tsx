import { useEffect, useRef, useState } from 'react'
import { Shuffle } from 'lucide-react'
import {
  avatarAccessories,
  avatarColors,
  avatarEyes,
  avatarMouths,
  avatarShapes,
  parseAvatarPreset,
  randomAvatarPreset,
  serializeAvatarPreset,
  type AvatarPreset,
} from '#theme/avatar_parts'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { Button } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

type PartKey = keyof AvatarPreset

interface PartGroup {
  key: PartKey
  titleKey: string
  options: readonly string[]
  labelKey: (option: string) => string
}

const groups: PartGroup[] = [
  {
    key: 'shape',
    titleKey: 'common.assistant.builder.shape.title',
    options: avatarShapes,
    labelKey: (option) => `common.assistant.builder.shape.${option}`,
  },
  {
    key: 'eyes',
    titleKey: 'common.assistant.builder.eyes.title',
    options: avatarEyes,
    labelKey: (option) => `common.assistant.builder.eyes.${option}`,
  },
  {
    key: 'mouth',
    titleKey: 'common.assistant.builder.mouth.title',
    options: avatarMouths,
    labelKey: (option) => `common.assistant.builder.mouth.${option}`,
  },
  {
    key: 'accessory',
    titleKey: 'common.assistant.builder.accessory.title',
    options: avatarAccessories,
    labelKey: (option) => `common.assistant.builder.accessory.${option}`,
  },
  {
    key: 'color',
    titleKey: 'common.assistant.builder.color.title',
    options: avatarColors,
    labelKey: (option) => `common.assistant.builder.color.${option}`,
  },
]

/**
 * Parts-based avatar builder (ACC-28, AvatarBuilder mockup): a live
 * 112px preview and five radiogroup tile pickers (52px tiles). All
 * strings come from the shared `common` namespace so the same builder
 * works on the settings page and the admin defaults page. When `name`
 * is given, the serialized selection rides along as a hidden form field.
 */
export default function AvatarBuilder({
  value,
  name,
  onChange,
}: {
  value: string | AvatarPreset
  name?: string
  onChange?: (serialized: string) => void
}) {
  const { t } = useTranslation()
  const [preset, setPreset] = useState<AvatarPreset>(() => parseAvatarPreset(value))

  /**
   * K025-R1: re-sync when an Inertia reload delivers a newer stored
   * preset, so the preview/hidden field cannot go stale and overwrite
   * it on submit. This cannot clobber in-progress edits: both call
   * sites pass the stored profile/defaults value, which does not
   * change while the user clicks tiles (neither parent feeds builder
   * edits back into `value`), so `serializedValue` — and thus this
   * effect — stays idle during editing. Only a genuinely different
   * stored value from a reload replaces the selection.
   */
  const serializedValue = serializeAvatarPreset(parseAvatarPreset(value))
  const lastExternalValue = useRef(serializedValue)
  useEffect(() => {
    if (serializedValue !== lastExternalValue.current) {
      lastExternalValue.current = serializedValue
      setPreset(parseAvatarPreset(serializedValue))
    }
  }, [serializedValue])

  const apply = (next: AvatarPreset) => {
    setPreset(next)
    onChange?.(serializeAvatarPreset(next))
  }

  const serialized = serializeAvatarPreset(preset)

  return (
    <div data-slot="avatar-builder" className="flex flex-col gap-4">
      {name ? <input type="hidden" name={name} value={serialized} /> : null}

      <div className="flex items-center gap-4">
        <AssistantAvatar preset={preset} size={112} label={t('common.assistant.avatar.label')} />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => apply(randomAvatarPreset())}
        >
          <Shuffle aria-hidden="true" />
          {t('common.assistant.builder.random')}
        </Button>
      </div>

      {groups.map((group) => (
        <div key={group.key} className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">{t(group.titleKey)}</p>
          <div role="radiogroup" aria-label={t(group.titleKey)} className="flex flex-wrap gap-1.5">
            {group.options.map((option) => {
              const label = t(group.labelKey(option))
              const selected = preset[group.key] === option
              const candidate: AvatarPreset = { ...preset, [group.key]: option }
              return (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={label}
                  title={label}
                  onClick={() => apply(candidate)}
                  className={cn(
                    'grid size-[52px] cursor-pointer place-items-center rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                    selected
                      ? 'bg-brand-soft shadow-[inset_0_0_0_2px_var(--brand)]'
                      : 'bg-muted hover:bg-accent'
                  )}
                >
                  <AssistantAvatar preset={candidate} size={40} />
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
