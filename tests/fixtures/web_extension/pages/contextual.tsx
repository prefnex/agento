import React from 'react'
import { Head } from '@inertiajs/react'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { useTranslation } from '~/hooks/use_translation'

/** Neutral fixture contextual page (K152): reuses the core grouped list. */
export default function FixtureContextualPage() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-6">
      <Head title={t('web_fixture.contextual.title')} />
      <PageHeader title={t('web_fixture.contextual.title')} />
      <GroupedList>
        <GroupedListRow>
          <p>{t('web_fixture.contextual.description')}</p>
        </GroupedListRow>
      </GroupedList>
    </div>
  )
}
