import { Form, Link } from '@adonisjs/inertia/react'
import { usePage } from '@inertiajs/react'
import { LayoutDashboard, LogOut, Settings, ShieldCheck } from 'lucide-react'
import Logo from '~/components/common/logo'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import AssistantStatusBadge from '~/components/assistant/assistant_status_badge'
import { Avatar } from '~/components/ui/avatar'
import { Button, buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

function isActive(url: string, path: string): boolean {
  const pathname = url.split('?')[0]
  return pathname === path || pathname.startsWith(`${path}/`)
}

export default function Rail() {
  const { t } = useTranslation()
  const page = usePage()
  const user = page.props.user
  const assistantSummary = page.props.assistantSummary
  const manageInstance = page.props.can?.manageInstance === true
  const url = page.url ?? ''

  const linkClassName = (active: boolean) =>
    cn(
      buttonVariants({ variant: 'ghost', size: 'icon' }),
      'size-11',
      active && 'bg-brand-soft text-brand shadow-elevation-1'
    )

  return (
    <aside
      data-slot="rail"
      className="glass-regular sticky top-0 hidden h-dvh w-18 shrink-0 flex-col items-center gap-2 px-2 py-4 md:flex"
    >
      <Logo size={26} />

      {user ? (
        <Link
          route="settings.account.show"
          aria-label={t('common.nav.settings')}
          title={t('common.nav.settings')}
          className="mt-2 inline-flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Avatar size="md">{user.initials}</Avatar>
        </Link>
      ) : null}

      {assistantSummary ? (
        <div className="mt-3 flex w-full flex-col items-center gap-1.5 px-0.5">
          <AssistantAvatar
            preset={assistantSummary.avatarPreset}
            size="md"
            status={assistantSummary.status.state}
            label={t('common.assistant.avatar.label')}
          />
          <AssistantStatusBadge
            status={assistantSummary.status}
            className="h-5 w-full px-1 text-[10px]"
          />
        </div>
      ) : null}

      <nav aria-label={t('common.nav.primary')} className="mt-4 flex flex-col items-center gap-1">
        <Link
          route="dashboard"
          aria-label={t('common.nav.dashboard')}
          title={t('common.nav.dashboard')}
          aria-current={isActive(url, '/dashboard') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/dashboard'))}
        >
          <LayoutDashboard aria-hidden="true" />
        </Link>
        <Link
          route="settings.account.show"
          aria-label={t('common.nav.settings')}
          title={t('common.nav.settings')}
          aria-current={isActive(url, '/settings/account') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/settings/account'))}
        >
          <Settings aria-hidden="true" />
        </Link>
        {manageInstance ? (
          <Link
            route="admin.instance.show"
            aria-label={t('common.nav.admin')}
            title={t('common.nav.admin')}
            aria-current={isActive(url, '/admin/instance') ? 'page' : undefined}
            className={linkClassName(isActive(url, '/admin/instance'))}
          >
            <ShieldCheck aria-hidden="true" />
          </Link>
        ) : null}
      </nav>

      <div className="mt-auto">
        <Form route="session.destroy">
          <Button
            type="submit"
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label={t('common.actions.signOut')}
            title={t('common.actions.signOut')}
          >
            <LogOut aria-hidden="true" />
          </Button>
        </Form>
      </div>
    </aside>
  )
}
