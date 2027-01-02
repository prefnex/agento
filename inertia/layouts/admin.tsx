import { type ReactNode } from 'react'
import { Link } from '@adonisjs/inertia/react'
import { usePage } from '@inertiajs/react'
import {
  Bot,
  Cable,
  Cpu,
  Database,
  Palette,
  Puzzle,
  Send,
  Settings,
  Target,
  Users,
} from 'lucide-react'
import BottomBar from '~/components/common/bottom_bar'
import Breadcrumb from '~/components/common/breadcrumb'
import FlashToasts from '~/components/common/flash_toasts'
import Rail from '~/components/common/rail'
import SettingsOverlayProvider from '~/components/common/settings_overlay_provider'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'
import { cn } from '~/lib/utils'

function extensionIcon(icon: string) {
  if (icon === 'settings') {
    return <Settings aria-hidden="true" className="size-4 shrink-0" />
  }
  return <Puzzle aria-hidden="true" className="size-4 shrink-0" />
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const page = usePage<Data.Settings.AdminInstanceSettings>()
  const mailConfigured = page.props.mailConfigured
  const extensionPages = page.props.extensionPages ?? []
  const url = page.url ?? ''
  const instanceActive = url.split('?')[0] === '/admin/instance'
  const assistantPresetsActive = url.split('?')[0] === '/admin/assistant-presets'
  const appearanceActive = url.split('?')[0] === '/admin/appearance'
  const aiProvidersActive = url.split('?')[0] === '/admin/ai-providers'
  const channelsActive = url.split('?')[0] === '/admin/channels'
  const connectorsActive = url.split('?')[0] === '/admin/connectors'
  const accountsActive = url.split('?')[0] === '/admin/accounts'
  const storageBackendsActive = url.split('?')[0] === '/admin/storage-backends'
  const goalCategoriesActive = url.split('?')[0] === '/admin/goal-categories'

  return (
    <SettingsOverlayProvider>
      <div className="flex min-h-dvh w-full">
        <Rail />

        <aside
          data-slot="admin-sub-sidebar"
          className="glass-regular sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-4 px-3 py-5 md:flex"
        >
          <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {t('admin.nav.title')}
          </p>
          <nav aria-label={t('admin.nav.title')} className="flex flex-col gap-1">
            <Link
              route="admin.instance.show"
              aria-current={instanceActive ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                instanceActive
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Settings aria-hidden="true" className="size-4 shrink-0" />
              {t('admin.nav.instanceSettings')}
            </Link>
            <Link
              route="admin.accounts.show"
              aria-current={accountsActive ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                accountsActive
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Users aria-hidden="true" className="size-4 shrink-0" />
              {t('admin.nav.accounts')}
            </Link>

            <Link
              route="admin.assistantPresets.show"
              aria-current={assistantPresetsActive ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                assistantPresetsActive
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Bot aria-hidden="true" className="size-4 shrink-0" />
              {t('admin.nav.assistantPresets')}
            </Link>

            <Link
              route="admin.aiProviders.show"
              aria-current={aiProvidersActive ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                aiProvidersActive
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Cpu aria-hidden="true" className="size-4 shrink-0" />
              {t('admin.nav.aiProviders')}
            </Link>

            <Link
              route="admin.appearance.show"
              aria-current={appearanceActive ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                appearanceActive
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Palette aria-hidden="true" className="size-4 shrink-0" />
              {t('admin.nav.appearance')}
            </Link>

            <Link
              route="admin.channels.show"
              aria-current={channelsActive ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                channelsActive
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Send aria-hidden="true" className="size-4 shrink-0" />
              {t('admin.nav.channels')}
            </Link>

            <Link
              route="admin.connectors.show"
              aria-current={connectorsActive ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                connectorsActive
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Cable aria-hidden="true" className="size-4 shrink-0" />
              {t('admin.nav.connectors')}
            </Link>

            <Link
              route="admin.storageBackends.show"
              aria-current={storageBackendsActive ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                storageBackendsActive
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Database aria-hidden="true" className="size-4 shrink-0" />
              {t('admin.nav.storageBackends')}
            </Link>

            <Link
              route="admin.goalCategories.show"
              aria-current={goalCategoriesActive ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                goalCategoriesActive
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Target aria-hidden="true" className="size-4 shrink-0" />
              {t('admin.nav.goalCategories')}
            </Link>

            {extensionPages.map((extensionPage) => (
              <Link
                key={extensionPage.key}
                route={extensionPage.routeName as 'extensions.page.show'}
                routeParams={
                  (extensionPage.routeParams ?? { key: extensionPage.key }) as { key: string }
                }
                className={cn(
                  'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  'text-foreground hover:bg-accent hover:text-accent-foreground'
                )}
              >
                {extensionIcon(extensionPage.icon)}
                {t(extensionPage.labelKey)}
              </Link>
            ))}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col pb-24 md:pb-0">
          <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 lg:px-10">
            <Breadcrumb
              ariaLabel={t('common.breadcrumb')}
              items={[
                { label: t('admin.breadcrumb.admin'), route: 'admin.instance.show' },
                accountsActive
                  ? { label: t('admin.breadcrumb.accounts') }
                  : goalCategoriesActive
                    ? { label: t('admin.breadcrumb.goalCategories') }
                    : storageBackendsActive
                      ? { label: t('admin.breadcrumb.storageBackends') }
                      : channelsActive
                        ? { label: t('admin.breadcrumb.channels') }
                        : aiProvidersActive
                          ? { label: t('admin.breadcrumb.aiProviders') }
                          : appearanceActive
                            ? { label: t('admin.breadcrumb.appearance') }
                            : assistantPresetsActive
                              ? { label: t('admin.breadcrumb.assistantPresets') }
                              : { label: t('admin.breadcrumb.instance') },
              ]}
            />

            {mailConfigured === false ? (
              <Alert variant="warning">
                <AlertDescription>{t('admin.mailNotConfigured')}</AlertDescription>
              </Alert>
            ) : null}

            {children}
          </main>
        </div>

        <BottomBar />
        <FlashToasts />
      </div>
    </SettingsOverlayProvider>
  )
}
