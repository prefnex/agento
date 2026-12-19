import { Link } from '@adonisjs/inertia/react'
import { usePage } from '@inertiajs/react'
import {
  Bell,
  Brain,
  Cable,
  FolderOpen,
  LayoutDashboard,
  Lightbulb,
  ListChecks,
  MessagesSquare,
  Rss,
  ShieldCheck,
  Vault,
} from 'lucide-react'
import Logo from '~/components/common/logo'
import MoreMenu from '~/components/common/more_menu'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import AssistantStatusBadge from '~/components/assistant/assistant_status_badge'
import { buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

function isActive(url: string, path: string): boolean {
  const pathname = url.split('?')[0]
  return pathname === path || pathname.startsWith(`${path}/`)
}

export default function Rail() {
  const { t } = useTranslation()
  const page = usePage()
  const assistantSummary = page.props.assistantSummary
  const ideasCount = page.props.ideasCount ?? 0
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

      {assistantSummary ? (
        <div className="mt-3 flex w-full flex-col items-center gap-1.5 px-0.5">
          <AssistantAvatar
            preset={assistantSummary.avatarPreset}
            size={44}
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
          route="chats.index"
          aria-label={t('common.nav.chats')}
          title={t('common.nav.chats')}
          aria-current={isActive(url, '/chats') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/chats'))}
        >
          <MessagesSquare aria-hidden="true" />
        </Link>
        <Link
          route="tasks.index"
          aria-label={t('common.nav.tasks')}
          title={t('common.nav.tasks')}
          aria-current={isActive(url, '/tasks') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/tasks'))}
        >
          <ListChecks aria-hidden="true" />
        </Link>
        <Link
          route="tasks.ideas.index"
          aria-label={t('common.nav.ideas')}
          title={t('common.nav.ideas')}
          aria-current={isActive(url, '/tasks/ideas') ? 'page' : undefined}
          className={cn(linkClassName(isActive(url, '/tasks/ideas')), 'relative')}
        >
          <Lightbulb aria-hidden="true" />
          {ideasCount > 0 ? (
            <span className="bg-brand text-brand-foreground absolute -top-0.5 -end-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-medium">
              {ideasCount}
            </span>
          ) : null}
        </Link>
        <Link
          route="feed.index"
          aria-label={t('common.nav.feed')}
          title={t('common.nav.feed')}
          aria-current={isActive(url, '/feed') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/feed'))}
        >
          <Rss aria-hidden="true" />
        </Link>
        <Link
          route="schedule.index"
          aria-label={t('common.nav.schedule')}
          title={t('common.nav.schedule')}
          aria-current={isActive(url, '/schedule') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/schedule'))}
        >
          <Bell aria-hidden="true" />
        </Link>
        <Link
          route="memory.index"
          aria-label={t('common.nav.memory')}
          title={t('common.nav.memory')}
          aria-current={isActive(url, '/memory') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/memory'))}
        >
          <Brain aria-hidden="true" />
        </Link>
        <Link
          route="vault.index"
          aria-label={t('common.nav.vault')}
          title={t('common.nav.vault')}
          aria-current={isActive(url, '/vault') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/vault'))}
        >
          <Vault aria-hidden="true" />
        </Link>
        <Link
          route="connections.index"
          aria-label={t('common.nav.connections')}
          title={t('common.nav.connections')}
          aria-current={isActive(url, '/connections') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/connections'))}
        >
          <Cable aria-hidden="true" />
        </Link>
        <Link
          route="spaces.index"
          aria-label={t('common.nav.spaces')}
          title={t('common.nav.spaces')}
          aria-current={isActive(url, '/spaces') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/spaces'))}
        >
          <FolderOpen aria-hidden="true" />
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
        <MoreMenu triggerClassName={linkClassName(false)} />
      </div>
    </aside>
  )
}
