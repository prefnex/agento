import React from 'react'
import { Head } from '@inertiajs/react'
import AdminLayout from '~/layouts/admin'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { useTranslation } from '~/hooks/use_translation'

/** Neutral fixture admin page (K152): reuses the core admin layout/list. */
export default function FixtureAdminPage() {
  const { t } = useTranslation()
  return (
    <AdminLayout>
      <Head title={t('web_fixture.admin.title')} />
      <PageHeader title={t('web_fixture.admin.title')} />
      <GroupedList>
        <GroupedListRow>
          <p>{t('web_fixture.admin.description')}</p>
        </GroupedListRow>
      </GroupedList>
    </AdminLayout>
  )
}
