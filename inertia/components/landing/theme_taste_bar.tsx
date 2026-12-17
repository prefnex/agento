import { useState } from 'react'
import { Layers, Sparkles } from 'lucide-react'
import { usePage } from '@inertiajs/react'
import Swatch, { type AccentPreset } from '~/components/common/swatch'
import { Card } from '~/components/ui/card'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle_group'
import { useTranslation } from '~/hooks/use_translation'

const ACCENTS: readonly AccentPreset[] = [
  'blue',
  'violet',
  'teal',
  'green',
  'orange',
  'pink',
  'graphite',
]

function isAccent(value: unknown): value is AccentPreset {
  return typeof value === 'string' && ACCENTS.includes(value as AccentPreset)
}

export default function ThemeTasteBar() {
  const { t } = useTranslation()
  const page = usePage()
  const initialAccent = isAccent(page.props.preferences?.accent)
    ? page.props.preferences.accent
    : 'blue'
  const initialGlass = page.props.preferences?.glass === 'reduced' ? 'reduced' : 'on'

  const [accent, setAccent] = useState<AccentPreset>(initialAccent)
  const [glass, setGlass] = useState<'on' | 'reduced'>(initialGlass)

  const handleAccent = (next: AccentPreset) => {
    setAccent(next)
    document.documentElement.setAttribute('data-accent', next)
  }

  const handleGlass = (values: string[]) => {
    const next = values[0]
    if ((next === 'on' || next === 'reduced') && next !== glass) {
      setGlass(next)
      document.documentElement.setAttribute('data-glass', next)
    }
  }

  return (
    <Card className="flex-col items-start justify-between gap-4 rounded-2xl p-4 sm:flex-row sm:items-center sm:px-5">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold">{t('home.taste.title')}</span>
        <span className="text-xs text-muted-foreground">{t('home.taste.hint')}</span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div
          role="group"
          aria-label={t('home.taste.accentsLabel')}
          className="flex flex-wrap items-center gap-0.5"
        >
          {ACCENTS.map((item) => (
            <Swatch
              key={item}
              accent={item}
              label={t(`home.taste.accents.${item}`)}
              selected={accent === item}
              onSelect={handleAccent}
            />
          ))}
        </div>

        <ToggleGroup value={[glass]} onValueChange={handleGlass}>
          <ToggleGroupItem value="on" aria-label={t('home.taste.glassOn')}>
            <Sparkles className="size-4" aria-hidden="true" />
            <span>{t('home.taste.glassOn')}</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="reduced" aria-label={t('home.taste.glassReduced')}>
            <Layers className="size-4" aria-hidden="true" />
            <span>{t('home.taste.glassReduced')}</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </Card>
  )
}
