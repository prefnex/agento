import { useEffect, useRef, useState } from 'react'
import { router, usePage } from '@inertiajs/react'
import { Palette } from 'lucide-react'
import { toast } from 'sonner'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import Segmented from '~/components/common/segmented'
import Swatch, { type AccentPreset } from '~/components/common/swatch'
import { Switch } from '~/components/ui/switch'
import { Input } from '~/components/ui/input'
import { useTranslation } from '~/hooks/use_translation'
import {
  applyThemePreview,
  prefersReducedMotion,
  prefersReducedTransparency,
} from '~/lib/theme_preview'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'
import { presets, type PresetName } from '#theme/defaults'

type AppearancePatch = {
  themeMode?: 'light' | 'dark' | 'system'
  themeAccent?: string | null
  themePreset?: string | null
  reduceTransparency?: boolean
  reduceMotion?: boolean
  quietStart?: string | null
  quietEnd?: string | null
}

const PRESET_ACCENTS: AccentPreset[] = [
  'blue',
  'violet',
  'teal',
  'green',
  'orange',
  'pink',
  'graphite',
]
const PRESET_NAMES: PresetName[] = ['soft', 'round', 'compact', 'sharp']

export default function AppearanceSettings({
  appearance,
  allow,
  defaults,
}: Data.Appearance.UserAppearance) {
  const { t } = useTranslation()
  const page = usePage()
  const avatarPreset = page.props.assistantSummary?.avatarPreset ?? null

  const [mode, setMode] = useState<'light' | 'dark' | 'system'>(
    appearance.mode as 'light' | 'dark' | 'system'
  )
  const [accent, setAccent] = useState<string | null>(appearance.accent)
  const [preset, setPreset] = useState<string | null>(appearance.preset)
  const [reduceTransparency, setReduceTransparency] = useState(() =>
    appearance.hasPreference ? appearance.reduceTransparency : prefersReducedTransparency()
  )
  const [reduceMotion, setReduceMotion] = useState(() =>
    appearance.hasPreference ? appearance.reduceMotion : prefersReducedMotion()
  )
  const [quietStart, setQuietStart] = useState(appearance.quietStart ?? '')
  const [quietEnd, setQuietEnd] = useState(appearance.quietEnd ?? '')

  const pendingRef = useRef<AppearancePatch>({})
  const timerRef = useRef<number | null>(null)

  const effectiveAccent = accent ?? defaults.accent
  const effectivePreset = (preset ?? defaults.preset) as PresetName

  const preview = (
    nextMode: typeof mode,
    nextAccent: string | null,
    nextPreset: string | null,
    nextReduceTransparency: boolean,
    nextReduceMotion: boolean
  ) => {
    applyThemePreview(document.documentElement, {
      mode: nextMode,
      accent: nextAccent ?? defaults.accent,
      preset: (nextPreset ?? defaults.preset) as PresetName,
      reduceTransparency: nextReduceTransparency,
      reduceMotion: nextReduceMotion,
      customAccent: defaults.customAccent,
      avatarPreset,
      fallbackAccent: defaults.accent,
    })
  }

  const queueSave = (patch: AppearancePatch) => {
    pendingRef.current = { ...pendingRef.current, ...patch }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
    }
    timerRef.current = window.setTimeout(() => {
      const data = pendingRef.current
      pendingRef.current = {}
      timerRef.current = null
      router.patch('/settings/appearance', data, {
        preserveState: true,
        preserveScroll: true,
        onSuccess: () => toast.success(t('settings.appearance.saved')),
      })
    }, 600)
  }

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
      // Flush a pending save instead of silently discarding it when
      // the user navigates away inside the debounce window (THM-07).
      const data = pendingRef.current
      pendingRef.current = {}
      if (Object.keys(data).length > 0) {
        router.patch('/settings/appearance', data, {
          preserveState: true,
          preserveScroll: true,
        })
      }
    }
  }, [])

  const onModeChange = (next: string) => {
    const nextMode = next as typeof mode
    setMode(nextMode)
    preview(nextMode, accent, preset, reduceTransparency, reduceMotion)
    queueSave({ themeMode: nextMode })
  }

  const onAccentChange = (next: string) => {
    setAccent(next)
    preview(mode, next, preset, reduceTransparency, reduceMotion)
    queueSave({ themeAccent: next })
  }

  const onPresetChange = (next: string) => {
    setPreset(next)
    preview(mode, accent, next, reduceTransparency, reduceMotion)
    queueSave({ themePreset: next })
  }

  const onReduceTransparencyChange = (next: boolean) => {
    setReduceTransparency(next)
    preview(mode, accent, preset, next, reduceMotion)
    queueSave({ reduceTransparency: next })
  }

  const onReduceMotionChange = (next: boolean) => {
    setReduceMotion(next)
    preview(mode, accent, preset, reduceTransparency, next)
    queueSave({ reduceMotion: next })
  }

  const onQuietStartChange = (next: string) => {
    setQuietStart(next)
    queueSave({ quietStart: next || null })
  }

  const onQuietEndChange = (next: string) => {
    setQuietEnd(next)
    queueSave({ quietEnd: next || null })
  }

  const allowedAccents = PRESET_ACCENTS.filter((name) => allow.accents.includes(name))
  const allowedPresets = PRESET_NAMES.filter((name) => allow.presets.includes(name))

  return (
    <>
      <PageHeader title={t('settings.appearance.title')} />

      <div className="flex flex-col gap-6">
        <GroupedList title={t('settings.appearance.mode.title')}>
          <GroupedListRow>
            <Segmented
              value={mode}
              onChange={onModeChange}
              ariaLabel={t('settings.appearance.mode.title')}
              options={[
                { value: 'light', label: t('common.theme.light') },
                { value: 'dark', label: t('common.theme.dark') },
                { value: 'system', label: t('common.theme.system') },
              ]}
            />
          </GroupedListRow>
        </GroupedList>

        <GroupedList title={t('settings.appearance.accent.title')}>
          {allow.userChoice ? (
            <GroupedListRow className="flex-wrap">
              <div className="flex flex-wrap items-center gap-2">
                {allowedAccents.map((name) => (
                  <Swatch
                    key={name}
                    accent={name}
                    label={t(`settings.appearance.accents.${name}`)}
                    selected={effectiveAccent === name}
                    onSelect={onAccentChange}
                  />
                ))}
                {allow.accents.includes('from_avatar') ? (
                  <button
                    type="button"
                    data-slot="swatch"
                    aria-label={t('settings.appearance.accent.fromAvatar')}
                    aria-pressed={accent === 'from_avatar'}
                    onClick={() => onAccentChange('from_avatar')}
                    className={cn(
                      'press inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                      accent === 'from_avatar' && 'ring-2 ring-ring ring-offset-2 ring-offset-card'
                    )}
                  >
                    <Palette aria-hidden="true" className="size-4" />
                    {t('settings.appearance.accent.fromAvatar')}
                  </button>
                ) : null}
              </div>
            </GroupedListRow>
          ) : (
            <GroupedListRow>
              <p className="text-sm text-muted-foreground">
                {t('settings.appearance.accent.adminSetNotice')}
              </p>
            </GroupedListRow>
          )}
        </GroupedList>

        <GroupedList title={t('settings.appearance.style.title')}>
          {allow.userChoice ? (
            <GroupedListRow className="flex-col items-stretch">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {allowedPresets.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={effectivePreset === name}
                    onClick={() => onPresetChange(name)}
                    className={cn(
                      'press flex min-h-11 flex-col items-center gap-2 rounded-xl border border-border bg-card p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      effectivePreset === name && 'ring-2 ring-ring'
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="block size-10 bg-brand-soft"
                      style={{ borderRadius: `${presets[name].radius * 12}px` }}
                    />
                    <span className="text-sm font-medium">
                      {t(`settings.appearance.style.${name}`)}
                    </span>
                  </button>
                ))}
              </div>
            </GroupedListRow>
          ) : (
            <GroupedListRow>
              <p className="text-sm text-muted-foreground">
                {t('settings.appearance.accent.adminSetNotice')}
              </p>
            </GroupedListRow>
          )}
        </GroupedList>

        <GroupedList title={t('settings.appearance.accessibility.title')}>
          <GroupedListRow>
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">
                {t('settings.appearance.accessibility.reduceTransparency')}
              </span>
              <span className="text-sm text-muted-foreground">
                {t('settings.appearance.accessibility.reduceTransparencyHint')}
              </span>
            </div>
            <Switch
              checked={reduceTransparency}
              onCheckedChange={onReduceTransparencyChange}
              aria-label={t('settings.appearance.accessibility.reduceTransparency')}
            />
          </GroupedListRow>
          <GroupedListRow>
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">
                {t('settings.appearance.accessibility.reduceMotion')}
              </span>
              <span className="text-sm text-muted-foreground">
                {t('settings.appearance.accessibility.reduceMotionHint')}
              </span>
            </div>
            <Switch
              checked={reduceMotion}
              onCheckedChange={onReduceMotionChange}
              aria-label={t('settings.appearance.accessibility.reduceMotion')}
            />
          </GroupedListRow>
        </GroupedList>

        <GroupedList title={t('settings.appearance.quiet.title')}>
          <GroupedListRow>
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">{t('settings.appearance.quiet.start')}</span>
              <span className="text-sm text-muted-foreground">
                {t('settings.appearance.quiet.hint')}
              </span>
            </div>
            <Input
              type="time"
              value={quietStart}
              onChange={(event) => onQuietStartChange(event.target.value)}
              aria-label={t('settings.appearance.quiet.start')}
              className="w-36"
            />
          </GroupedListRow>
          <GroupedListRow>
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">{t('settings.appearance.quiet.end')}</span>
            </div>
            <Input
              type="time"
              value={quietEnd}
              onChange={(event) => onQuietEndChange(event.target.value)}
              aria-label={t('settings.appearance.quiet.end')}
              className="w-36"
            />
          </GroupedListRow>
        </GroupedList>
      </div>
    </>
  )
}
