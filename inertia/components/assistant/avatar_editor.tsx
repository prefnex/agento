import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  avatarColors,
  avatarEyewear,
  avatarHeadwear,
  avatarLooks,
  avatarOutfits,
  outfitSwatches,
  parseAvatarPreset,
  serializeAvatarPreset,
  type AvatarLook,
  type AvatarPreset,
} from '#theme/avatar_parts'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import AssistantCharacter from '~/components/assistant/assistant_character'
import { useTranslation } from '~/hooks/use_translation'
import type { CharacterExpression } from '~/lib/assistant_expression'
import { cn } from '~/lib/utils'

const looks = Object.keys(avatarLooks) as AvatarLook[]

/** What he does when poked, in turn, so a look can be seen in motion. */
const TRICKS: CharacterExpression[] = [
  'happy',
  'coffee',
  'celebrating',
  'coding',
  'scared',
  'loving',
  'searching',
  'running',
  'reading',
  'greeting',
]
const TRICK_MS = 8_000

/**
 * Dresses the character (ACC-28): the live character as the preview, the
 * ready-made looks, then each piece on its own. All strings come from the
 * shared `common` namespace so it works on the settings page and the admin
 * defaults page. The selection rides along as a hidden form field.
 */
export default function AvatarEditor({ value, name }: { value: string; name: string }) {
  const { t } = useTranslation()
  const stored = serializeAvatarPreset(parseAvatarPreset(value))
  const [preset, setPreset] = useState<AvatarPreset>(() => parseAvatarPreset(value))

  /** K025-R1: a reload that delivers a newer stored avatar replaces the selection. */
  const lastStored = useRef(stored)
  useEffect(() => {
    if (stored !== lastStored.current) {
      lastStored.current = stored
      setPreset(parseAvatarPreset(stored))
    }
  }, [stored])

  const [pokes, setPokes] = useState(0)
  const [trick, setTrick] = useState<CharacterExpression>('idle')
  useEffect(() => {
    if (pokes === 0) {
      return
    }
    const timer = window.setTimeout(() => setTrick('idle'), TRICK_MS)
    return () => window.clearTimeout(timer)
  }, [pokes])

  const change = (part: Partial<AvatarPreset>) => setPreset((current) => ({ ...current, ...part }))
  const wears = (look: AvatarLook) => {
    const { headwear, eyewear, outfit } = avatarLooks[look]
    return preset.headwear === headwear && preset.eyewear === eyewear && preset.outfit === outfit
  }

  return (
    <div
      data-slot="avatar-editor"
      className="flex flex-col items-center gap-6 md:flex-row md:items-start"
    >
      <input type="hidden" name={name} value={serializeAvatarPreset(preset)} />
      <div className="flex w-40 shrink-0 flex-col items-center gap-2 text-center">
        <AssistantCharacter
          expression={trick}
          size={160}
          preset={preset}
          label={t('common.assistant.avatar.label')}
          onPoke={() => {
            setTrick(TRICKS[pokes % TRICKS.length])
            setPokes(pokes + 1)
          }}
        />
        <p className="text-muted-foreground text-xs">{t('common.assistant.editor.hint')}</p>
      </div>
      <div className="flex w-full min-w-0 flex-col gap-5">
        <Choices
          title={t('common.assistant.looks.title')}
          options={looks}
          isSelected={wears}
          onSelect={(look) => change(avatarLooks[look])}
          label={(look) => t(`common.assistant.looks.${look}`)}
          named
        >
          {(look) => (
            <AssistantAvatar preset={{ color: preset.color, ...avatarLooks[look] }} size={52} />
          )}
        </Choices>
        <Choices
          title={t('common.assistant.colors.title')}
          options={avatarColors}
          isSelected={(color) => color === preset.color}
          onSelect={(color) => change({ color })}
          label={(color) => t(`common.assistant.colors.${color}`)}
        >
          {(color) => (
            <AssistantAvatar
              preset={{ color, headwear: 'none', eyewear: 'none', outfit: 'navy' }}
              size={40}
            />
          )}
        </Choices>
        <Choices
          title={t('common.assistant.headwear.title')}
          options={avatarHeadwear}
          isSelected={(headwear) => headwear === preset.headwear}
          onSelect={(headwear) => change({ headwear })}
          label={(headwear) => t(`common.assistant.headwear.${headwear}`)}
        >
          {(headwear) => (
            <AssistantAvatar preset={{ ...preset, headwear, eyewear: 'none' }} size={40} />
          )}
        </Choices>
        <Choices
          title={t('common.assistant.eyewear.title')}
          options={avatarEyewear}
          isSelected={(eyewear) => eyewear === preset.eyewear}
          onSelect={(eyewear) => change({ eyewear })}
          label={(eyewear) => t(`common.assistant.eyewear.${eyewear}`)}
        >
          {(eyewear) => (
            <AssistantAvatar preset={{ ...preset, eyewear, headwear: 'none' }} size={40} />
          )}
        </Choices>
        <Choices
          title={t('common.assistant.outfits.title')}
          options={avatarOutfits}
          isSelected={(outfit) => outfit === preset.outfit}
          onSelect={(outfit) => change({ outfit })}
          label={(outfit) => t(`common.assistant.outfits.${outfit}`)}
        >
          {(outfit) => (
            <span
              className="border-border block size-7 rounded-full border"
              style={{ backgroundColor: outfitSwatches[outfit] }}
            />
          )}
        </Choices>
      </div>
    </div>
  )
}

/** One labelled radiogroup of pictures. */
function Choices<T extends string>({
  title,
  options,
  isSelected,
  onSelect,
  label,
  named = false,
  children,
}: {
  title: string
  options: readonly T[]
  isSelected: (option: T) => boolean
  onSelect: (option: T) => void
  label: (option: T) => string
  /** Writes the name under each picture too. */
  named?: boolean
  children: (option: T) => ReactNode
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">{title}</p>
      <div role="radiogroup" aria-label={title} className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const selected = isSelected(option)
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={label(option)}
              title={label(option)}
              onClick={() => onSelect(option)}
              className={cn(
                'focus-visible:ring-ring focus-visible:ring-offset-background flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
                named ? 'w-20 py-2' : 'size-[52px]',
                selected
                  ? 'bg-brand-soft shadow-[inset_0_0_0_2px_var(--brand)]'
                  : 'bg-muted hover:bg-accent'
              )}
            >
              {children(option)}
              {named && <span className="text-xs">{label(option)}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}
