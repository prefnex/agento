import React from 'react'
import { Head } from '@inertiajs/react'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { useTranslation } from '~/hooks/use_translation'

/** Neutral fixture settings page (K152): reuses the core grouped list. */
export default function FixtureSettingsPage() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-6">
      <Head title={t('web_fixture.settings.title')} />
      <PageHeader title={t('web_fixture.settings.title')} />
      <GroupedList>
        <GroupedListRow>
          <p>{t('web_fixture.settings.description')}</p>
        </GroupedListRow>
      </GroupedList>
    </div>
  )
}
