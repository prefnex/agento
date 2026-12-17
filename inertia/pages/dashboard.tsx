import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import AppLayout from '~/layouts/app'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import PageHeader from '~/components/common/page_header'
import LocaleSwitcher from '~/components/common/locale_switcher'
import ModeSwitcher from '~/components/common/mode_switcher'
import { useTranslation } from '~/hooks/use_translation'
import type { InertiaProps } from '~/types'

type PageProps = InertiaProps

export default function Dashboard({ user }: PageProps) {
  const { t } = useTranslation()
  const name = user?.fullName?.trim() || user?.email || ''

  return (
    <>
      <Head title={t('dashboard.title')} />

      <PageHeader
        title={t('dashboard.title')}
        actions={
          <>
            <LocaleSwitcher />
            <ModeSwitcher />
            <Form route="session.destroy">
              <Button type="submit" variant="secondary">
                {t('common.actions.signOut')}
              </Button>
            </Form>
          </>
        }
      />

      <Card>
        <p className="text-base">{t('dashboard.welcome', { name })}</p>
      </Card>
    </>
  )
}

Dashboard.layout = [AppLayout]
