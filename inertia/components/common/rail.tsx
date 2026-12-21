import { Link } from '@adonisjs/inertia/react'
import { usePage } from '@inertiajs/react'
import MoreMenu from '~/components/common/more_menu'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

type IconAnim = 'bell' | 'wiggle' | 'bounce' | 'pulse' | 'tilt'

// Exact SVG paths from docs/engineering/design-system/mockups/Rail.dc.html (.sv, stroke-width 1.8)
const RAIL_PATHS = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  chats: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z',
  tasks: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 12l3 3 5-6',
  ideas: 'M12 3a6 6 0 0 0-4 10.5V17h8v-3.5A6 6 0 0 0 12 3zM9 21h6',
  feed: 'M5 5h14M5 12h14M5 19h9',
  spaces: 'M3 8l9-4 9 4-9 4zM3 13l9 4 9-4M3 18l9 4 9-4',
  reminders: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  memory: 'M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z',
  vault: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  connections: 'M9 7V3M15 7V3M6 7h12v4a6 6 0 0 1-12 0zM12 17v4',
  admin: 'M12 3l7 3v6c0 4.5-3 8-7 9-4-1-7-4.5-7-9V6l7-3z',
} as const

function isActive(url: string, path: string): boolean {
  const pathname = url.split('?')[0]
  return pathname === path || pathname.startsWith(`${path}/`)
}

function RailTooltip({ label }: { label: string }) {
  return (
    <span
      role="tooltip"
      className="glass-thick text-foreground pointer-events-none absolute start-[calc(100%+14px)] top-1/2 z-50 -translate-y-1/2 rounded-pill px-3.5 py-2 text-xs font-medium whitespace-nowrap opacity-0 transition-all duration-150 ease-out group-hover/nav:opacity-100 group-focus-visible/nav:opacity-100 ltr:-translate-x-1 ltr:group-hover/nav:translate-x-0 ltr:group-focus-visible/nav:translate-x-0 rtl:translate-x-1 rtl:group-hover/nav:translate-x-0 rtl:group-focus-visible/nav:translate-x-0 motion-reduce:transition-none"
    >
      {label}
    </span>
  )
}

function MockupIcon({ d, anim = 'pulse' }: { d: string; anim?: IconAnim }) {
  return (
    <span
      aria-hidden="true"
      className={cn('flex items-center justify-center', `rail-anim-${anim}`)}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="size-6 shrink-0"
      >
        <path d={d} />
      </svg>
    </span>
  )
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
      'group/nav relative flex size-11 items-center justify-center transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-pill',
      active
        ? 'bg-muted text-brand'
        : 'bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-brand'
    )

  return (
    <aside
      data-slot="rail"
      className="glass-regular sticky top-0 z-30 hidden h-dvh w-16 shrink-0 flex-col items-center rounded-none border-y-0 border-s-0 border-e py-5 md:flex"
    >
      {assistantSummary ? (
        <div className="flex shrink-0 items-center justify-center transition-transform duration-200 hover:scale-105 motion-reduce:transform-none">
          <AssistantAvatar
            preset={assistantSummary.avatarPreset}
            size={42}
            status={assistantSummary.status.state}
            label={t('common.assistant.avatar.label')}
          />
        </div>
      ) : null}

      <nav
        aria-label={t('common.nav.primary')}
        className="my-auto flex flex-col items-center gap-1.5 py-4"
      >
        <Link
          route="chats.index"
          aria-label={t('common.nav.chats')}
          aria-current={
            isActive(url, '/chats') || isActive(url, '/dashboard') ? 'page' : undefined
          }
          className={linkClassName(isActive(url, '/chats') || isActive(url, '/dashboard'))}
        >
          <MockupIcon d={RAIL_PATHS.chats} anim="wiggle" />
          <RailTooltip label={t('common.nav.chats')} />
        </Link>
        <Link
          route="tasks.index"
          aria-label={t('common.nav.tasks')}
          aria-current={isActive(url, '/tasks') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/tasks'))}
        >
          <MockupIcon d={RAIL_PATHS.tasks} anim="bounce" />
          <RailTooltip label={t('common.nav.tasks')} />
        </Link>
        <Link
          route="tasks.ideas.index"
          aria-label={t('common.nav.ideas')}
          aria-current={isActive(url, '/tasks/ideas') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/tasks/ideas'))}
        >
          <MockupIcon d={RAIL_PATHS.ideas} anim="tilt" />
          {ideasCount > 0 ? (
            <span className="bg-brand text-brand-foreground absolute top-0 end-0 flex h-5 min-w-5 items-center justify-center rounded-pill px-1 text-[11px] font-semibold">
              {ideasCount}
            </span>
          ) : null}
          <RailTooltip label={t('common.nav.ideas')} />
        </Link>
        <Link
          route="feed.index"
          aria-label={t('common.nav.feed')}
          aria-current={isActive(url, '/feed') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/feed'))}
        >
          <MockupIcon d={RAIL_PATHS.feed} anim="pulse" />
          <RailTooltip label={t('common.nav.feed')} />
        </Link>
        <Link
          route="spaces.index"
          aria-label={t('common.nav.spaces')}
          aria-current={isActive(url, '/spaces') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/spaces'))}
        >
          <MockupIcon d={RAIL_PATHS.spaces} anim="tilt" />
          <RailTooltip label={t('common.nav.spaces')} />
        </Link>
        <Link
          route="memory.index"
          aria-label={t('common.nav.memory')}
          aria-current={isActive(url, '/memory') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/memory'))}
        >
          <MockupIcon d={RAIL_PATHS.memory} anim="pulse" />
          <RailTooltip label={t('common.nav.memory')} />
        </Link>
        <Link
          route="vault.index"
          aria-label={t('common.nav.vault')}
          aria-current={isActive(url, '/vault') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/vault'))}
        >
          <MockupIcon d={RAIL_PATHS.vault} anim="bounce" />
          <RailTooltip label={t('common.nav.vault')} />
        </Link>
        <Link
          route="connections.index"
          aria-label={t('common.nav.connections')}
          aria-current={isActive(url, '/connections') ? 'page' : undefined}
          className={linkClassName(isActive(url, '/connections'))}
        >
          <MockupIcon d={RAIL_PATHS.connections} anim="wiggle" />
          <RailTooltip label={t('common.nav.connections')} />
        </Link>
        {manageInstance ? (
          <Link
            route="admin.instance.show"
            aria-label={t('common.nav.admin')}
            aria-current={isActive(url, '/admin/instance') ? 'page' : undefined}
            className={linkClassName(isActive(url, '/admin/instance'))}
          >
            <MockupIcon d={RAIL_PATHS.admin} anim="pulse" />
            <RailTooltip label={t('common.nav.admin')} />
          </Link>
        ) : null}
      </nav>

      <div className="flex shrink-0 flex-col items-center gap-2.5">
        <div aria-hidden="true" className="h-px w-10 bg-border" />
        <MoreMenu
          triggerClassName={cn(linkClassName(false), '[&_svg]:size-6 [&_svg]:stroke-[1.8]')}
        />
      </div>
    </aside>
  )
}
