import { useEffect, useRef, useState } from 'react'
import { Head, router } from '@inertiajs/react'
import { toast } from 'sonner'
import AdminLayout from '~/layouts/admin'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import Segmented from '~/components/common/segmented'
import Swatch, { type AccentPreset } from '~/components/common/swatch'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Slider } from '~/components/ui/slider'
import { Switch } from '~/components/ui/switch'
import { useTranslation } from '~/hooks/use_translation'
import { applyThemePreview } from '~/lib/theme_preview'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'
import { checkAccentContrast } from '#theme/contrast'
import { accents, presets, type Density, type FontName, type PresetName } from '#theme/defaults'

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
const FONT_NAMES: FontName[] = ['plex', 'readex', 'system']
const DENSITY_NAMES: Density[] = ['compact', 'comfortable', 'spacious']

export default function AdminAppearance({ theme }: Data.Appearance.AdminAppearance) {
  const { t } = useTranslation()
  const previewRef = useRef<HTMLDivElement>(null)

  const [accent, setAccent] = useState<string>(theme.default.accent)
  const [customLight, setCustomLight] = useState(theme.customAccent?.light ?? '')
  const [customDark, setCustomDark] = useState(theme.customAccent?.dark ?? '')
  const [preset, setPreset] = useState<PresetName>(theme.default.preset)
  const [styleMode, setStyleMode] = useState<'preset' | 'custom'>(
    theme.custom ? 'custom' : 'preset'
  )
  const [radius, setRadius] = useState(theme.custom?.radius ?? presets[theme.default.preset].radius)
  const [density, setDensity] = useState<Density>(
    theme.custom?.density ?? presets[theme.default.preset].density
  )
  const [font, setFont] = useState<FontName>(
    theme.custom?.font ?? presets[theme.default.preset].font
  )
  const [mode, setMode] = useState<'light' | 'dark' | 'system'>(
    theme.default.mode as 'light' | 'dark' | 'system'
  )
  const [userChoice, setUserChoice] = useState(theme.allow.userChoice)
  const [allowedAccents, setAllowedAccents] = useState<string[]>([...theme.allow.accents])
  const [allowedPresets, setAllowedPresets] = useState<string[]>([...theme.allow.presets])
  const [previewScheme, setPreviewScheme] = useState<'light' | 'dark'>('light')
  const [saving, setSaving] = useState(false)

  const isCustomAccent = accent === 'custom'
  const contrast = isCustomAccent ? checkAccentContrast(customLight, customDark) : null
  const minRatio = contrast ? Math.min(contrast.lightRatio, contrast.darkRatio) : 0

  useEffect(() => {
    const element = previewRef.current
    if (!element) {
      return
    }
    applyThemePreview(element, {
      mode: previewScheme,
      accent,
      preset,
      reduceTransparency: false,
      reduceMotion: false,
      custom: styleMode === 'custom' ? { radius, density, font } : null,
      customAccent: isCustomAccent ? { light: customLight, dark: customDark } : null,
    })
  }, [
    accent,
    customLight,
    customDark,
    preset,
    styleMode,
    radius,
    density,
    font,
    previewScheme,
    isCustomAccent,
  ])

  const toggleAllowedAccent = (name: string, checked: boolean) => {
    setAllowedAccents((current) =>
      checked ? [...new Set([...current, name])] : current.filter((item) => item !== name)
    )
  }

  const toggleAllowedPreset = (name: string, checked: boolean) => {
    setAllowedPresets((current) =>
      checked ? [...new Set([...current, name])] : current.filter((item) => item !== name)
    )
  }

  const save = () => {
    setSaving(true)
    router.patch(
      '/admin/appearance',
      {
        default: {
          accent,
          preset,
          glass: theme.default.glass,
          mode,
        },
        custom: styleMode === 'custom' ? { radius, density, font } : null,
        customAccent: isCustomAccent
          ? { light: customLight, dark: customDark }
          : theme.customAccent,
        allow: {
          userChoice,
          accents: allowedAccents,
          presets: allowedPresets,
        },
      },
      {
        preserveState: true,
        preserveScroll: true,
        onSuccess: () => toast.success(t('admin.appearance.saved')),
        onFinish: () => setSaving(false),
      }
    )
  }

  return (
    <>
      <Head title={t('admin.appearance.title')} />

      <div className="flex flex-col gap-6">
        <PageHeader title={t('admin.appearance.title')} />

        <p className="text-sm text-muted-foreground">{t('admin.appearance.subtitle')}</p>

        <div className="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
          <div className="flex flex-col gap-6">
            <GroupedList title={t('admin.appearance.defaultAccent.title')}>
              <GroupedListRow className="flex-col items-stretch gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  {PRESET_ACCENTS.map((name) => (
                    <Swatch
                      key={name}
                      accent={name}
                      label={t(`admin.appearance.accents.${name}`)}
                      selected={accent === name}
                      onSelect={setAccent}
                    />
                  ))}
                  <button
                    type="button"
                    data-slot="swatch"
                    aria-pressed={isCustomAccent}
                    aria-label={t('admin.appearance.defaultAccent.custom')}
                    onClick={() => setAccent('custom')}
                    className={cn(
                      'press inline-flex min-h-11 items-center rounded-full border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                      isCustomAccent && 'ring-2 ring-ring ring-offset-2 ring-offset-card'
                    )}
                  >
                    {t('admin.appearance.defaultAccent.custom')}
                  </button>
                </div>

                {isCustomAccent ? (
                  <div className="flex flex-col gap-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field>
                        <FieldLabel htmlFor="customAccentLight">
                          {t('admin.appearance.defaultAccent.customLight')}
                        </FieldLabel>
                        <Input
                          id="customAccentLight"
                          name="customAccentLight"
                          type="text"
                          dir="ltr"
                          value={customLight}
                          onChange={(event) => setCustomLight(event.target.value)}
                          placeholder={accents.blue.light}
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="customAccentDark">
                          {t('admin.appearance.defaultAccent.customDark')}
                        </FieldLabel>
                        <Input
                          id="customAccentDark"
                          name="customAccentDark"
                          type="text"
                          dir="ltr"
                          value={customDark}
                          onChange={(event) => setCustomDark(event.target.value)}
                          placeholder={accents.blue.dark}
                        />
                      </Field>
                    </div>
                    {contrast && contrast.ok ? (
                      <FieldDescription>
                        {t('admin.appearance.defaultAccent.contrastOk', {
                          ratio: minRatio.toFixed(2),
                        })}
                      </FieldDescription>
                    ) : (
                      <FieldDescription>
                        {t('admin.appearance.defaultAccent.contrastTooLow')}
                      </FieldDescription>
                    )}
                  </div>
                ) : null}
              </GroupedListRow>
            </GroupedList>

            <GroupedList title={t('admin.appearance.style.title')}>
              <GroupedListRow className="flex-col items-stretch gap-4">
                <Segmented
                  value={styleMode}
                  onChange={(next) => setStyleMode(next as 'preset' | 'custom')}
                  ariaLabel={t('admin.appearance.style.title')}
                  options={[
                    { value: 'preset', label: t('admin.appearance.style.preset') },
                    { value: 'custom', label: t('admin.appearance.style.custom') },
                  ]}
                />

                {styleMode === 'preset' ? (
                  <Segmented
                    value={preset}
                    onChange={(next) => setPreset(next as PresetName)}
                    ariaLabel={t('admin.appearance.style.preset')}
                    options={PRESET_NAMES.map((name) => ({
                      value: name,
                      label: t(`admin.appearance.style.${name}`),
                    }))}
                  />
                ) : (
                  <div className="flex flex-col gap-4">
                    <Field>
                      <FieldLabel htmlFor="customRadius">
                        {t('admin.appearance.style.radius')}
                      </FieldLabel>
                      <Slider
                        id="customRadius"
                        value={[radius]}
                        min={0}
                        max={1.5}
                        step={0.05}
                        onValueChange={(values) => {
                          const next = Array.isArray(values) ? values[0] : values
                          if (typeof next === 'number') {
                            setRadius(next)
                          }
                        }}
                      />
                      <FieldDescription>{radius.toFixed(2)}</FieldDescription>
                    </Field>
                    <Field>
                      <FieldLabel>{t('admin.appearance.style.density.title')}</FieldLabel>
                      <Segmented
                        value={density}
                        onChange={(next) => setDensity(next as Density)}
                        ariaLabel={t('admin.appearance.style.density.title')}
                        options={DENSITY_NAMES.map((name) => ({
                          value: name,
                          label: t(`admin.appearance.style.density.${name}`),
                        }))}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="customFont">
                        {t('admin.appearance.style.font.title')}
                      </FieldLabel>
                      <Select
                        value={font}
                        onValueChange={(next) => {
                          if (next) {
                            setFont(next as FontName)
                          }
                        }}
                        items={FONT_NAMES.map((name) => ({
                          value: name,
                          label: t(`admin.appearance.style.font.${name}`),
                        }))}
                      >
                        <SelectTrigger id="customFont">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FONT_NAMES.map((name) => (
                            <SelectItem key={name} value={name}>
                              {t(`admin.appearance.style.font.${name}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                )}
              </GroupedListRow>
            </GroupedList>

            <GroupedList title={t('admin.appearance.defaultMode.title')}>
              <GroupedListRow>
                <Segmented
                  value={mode}
                  onChange={(next) => setMode(next as 'light' | 'dark' | 'system')}
                  ariaLabel={t('admin.appearance.defaultMode.title')}
                  options={[
                    { value: 'light', label: t('common.theme.light') },
                    { value: 'dark', label: t('common.theme.dark') },
                    { value: 'system', label: t('common.theme.system') },
                  ]}
                />
              </GroupedListRow>
            </GroupedList>

            <GroupedList title={t('admin.appearance.allow.title')}>
              <GroupedListRow>
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium">
                    {t('admin.appearance.allow.userChoice')}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t('admin.appearance.allow.userChoiceHint')}
                  </span>
                </div>
                <Switch
                  checked={userChoice}
                  onCheckedChange={setUserChoice}
                  aria-label={t('admin.appearance.allow.userChoice')}
                />
              </GroupedListRow>
              <GroupedListRow className="flex-col items-stretch gap-3">
                <span className="text-sm font-medium">{t('admin.appearance.allow.accents')}</span>
                <div className="flex flex-col gap-2">
                  {[...PRESET_ACCENTS, 'from_avatar' as const].map((name) => (
                    <label key={name} className="flex min-h-11 cursor-pointer items-center gap-3">
                      <Checkbox
                        checked={allowedAccents.includes(name)}
                        onCheckedChange={(checked) => toggleAllowedAccent(name, checked === true)}
                        aria-label={t(`admin.appearance.accents.${name}`)}
                      />
                      <span className="text-sm">{t(`admin.appearance.accents.${name}`)}</span>
                    </label>
                  ))}
                </div>
              </GroupedListRow>
              <GroupedListRow className="flex-col items-stretch gap-3">
                <span className="text-sm font-medium">{t('admin.appearance.allow.presets')}</span>
                <div className="flex flex-col gap-2">
                  {PRESET_NAMES.map((name) => (
                    <label key={name} className="flex min-h-11 cursor-pointer items-center gap-3">
                      <Checkbox
                        checked={allowedPresets.includes(name)}
                        onCheckedChange={(checked) => toggleAllowedPreset(name, checked === true)}
                        aria-label={t(`admin.appearance.style.${name}`)}
                      />
                      <span className="text-sm">{t(`admin.appearance.style.${name}`)}</span>
                    </label>
                  ))}
                </div>
              </GroupedListRow>
            </GroupedList>

            <div className="flex justify-end">
              <Button type="button" onClick={save} disabled={saving} aria-busy={saving}>
                {t('admin.appearance.save')}
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-3 lg:sticky lg:top-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {t('admin.appearance.preview.title')}
              </h2>
              <Segmented
                value={previewScheme}
                onChange={(next) => setPreviewScheme(next as 'light' | 'dark')}
                ariaLabel={t('admin.appearance.preview.title')}
                options={[
                  { value: 'light', label: t('common.theme.light') },
                  { value: 'dark', label: t('common.theme.dark') },
                ]}
              />
            </div>
            <div
              ref={previewRef}
              className="glass-thick flex flex-col gap-3 overflow-hidden rounded-xl p-4 shadow-elevation-2"
            >
              <div className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                >
                  <span className="size-4 rounded-full bg-primary-foreground" />
                </span>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-medium">
                    {t('admin.appearance.preview.title')}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {t('admin.appearance.style.title')}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="inline-flex min-h-8 items-center rounded-full bg-brand px-3 text-xs font-medium text-primary-foreground">
                  {t('admin.appearance.save')}
                </span>
                <span className="inline-flex min-h-8 items-center rounded-full bg-brand-soft px-3 text-xs font-medium text-brand">
                  {t('admin.appearance.style.preset')}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

AdminAppearance.layout = [AdminLayout]
