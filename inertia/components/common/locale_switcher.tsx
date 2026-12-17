import { useRouter } from '@adonisjs/inertia/react'
import { useTranslation } from '~/hooks/use_translation'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle_group'

export default function LocaleSwitcher() {
  const { t, locale } = useTranslation()
  const router = useRouter()

  return (
    <ToggleGroup
      value={[locale]}
      onValueChange={(values) => {
        const next = values[0]
        if ((next === 'ar' || next === 'en') && next !== locale) {
          router.post({ route: 'locale.store' }, { locale: next })
        }
      }}
    >
      <ToggleGroupItem value="ar" lang="ar" aria-label={t('common.languages.ar')}>
        {t('common.languages.ar')}
      </ToggleGroupItem>
      <ToggleGroupItem value="en" lang="en" aria-label={t('common.languages.en')}>
        {t('common.languages.en')}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
