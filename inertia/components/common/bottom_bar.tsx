import { Link } from '@adonisjs/inertia/react'
import { usePage } from '@inertiajs/react'
import MoreMenu from '~/components/common/more_menu'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

// Exact SVG paths from docs/engineering/design-system/mockups/Rail.dc.html
const BOTTOM_PATHS = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  chats: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z',
  tasks: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 12l3 3 5-6',
  ideas: 'M12 3a6 6 0 0 0-4 10.5V17h8v-3.5A6 6 0 0 0 12 3zM9 21h6',
} as const

function isActive(url: string, path: string): boolean {
  const pathname = url.split('?')[0]
  return pathname === path || pathname.startsWith(`${path}/`)
}

function MockupBottomIcon({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-5 shrink-0"
    >
      <path d={d} />
    </svg>
  )
}

export default function BottomBar() {
  const { t } = useTranslation()
  const page = usePage()
  const ideasCount = page.props.ideasCount ?? 0
  const url = page.url ?? ''

  const linkClassName = (active: boolean) =>
    cn(
      'group/bot relative flex h-12 min-w-14 flex-col items-center justify-center gap-0.5 rounded-pill px-2 text-[10px] font-medium outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring [&_svg]:transition-transform [&_svg]:duration-200 hover:[&_svg]:scale-110 active:[&_svg]:scale-95 motion-reduce:[&_svg]:transform-none',
      active
        ? 'bg-muted text-brand'
        : 'bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-brand'
    )

  return (
    <nav
      data-slot="bottom-bar"
      aria-label={t('common.nav.primary')}
      className="glass-regular fixed inset-x-3 bottom-3 z-30 flex items-center justify-around rounded-pill px-2 py-1.5 md:hidden"
    >
      <Link
        route="chats.index"
        aria-label={t('common.nav.chats')}
        aria-current={
          isActive(url, '/chats') || isActive(url, '/dashboard') ? 'page' : undefined
        }
        className={linkClassName(isActive(url, '/chats') || isActive(url, '/dashboard'))}
      >
        <MockupBottomIcon d={BOTTOM_PATHS.chats} />
        <span className="truncate">{t('common.nav.chats')}</span>
      </Link>
      <Link
        route="tasks.index"
        aria-label={t('common.nav.tasks')}
        aria-current={isActive(url, '/tasks') ? 'page' : undefined}
        className={linkClassName(isActive(url, '/tasks'))}
      >
        <MockupBottomIcon d={BOTTOM_PATHS.tasks} />
        <span className="truncate">{t('common.nav.tasks')}</span>
      </Link>
      <Link
        route="tasks.ideas.index"
        aria-label={t('common.nav.ideas')}
        aria-current={isActive(url, '/tasks/ideas') ? 'page' : undefined}
        className={linkClassName(isActive(url, '/tasks/ideas'))}
      >
        <MockupBottomIcon d={BOTTOM_PATHS.ideas} />
        <span className="truncate">{t('common.nav.ideas')}</span>
        {ideasCount > 0 ? (
          <span className="bg-brand text-brand-foreground absolute top-0.5 end-1.5 flex h-4 min-w-4 items-center justify-center rounded-pill px-1 text-[10px] font-medium">
            {ideasCount}
          </span>
        ) : null}
      </Link>
      <MoreMenu triggerClassName={cn(linkClassName(false), 'px-2')} />
    </nav>
  )
}
