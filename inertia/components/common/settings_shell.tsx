import { useEffect, useState, type ReactNode } from 'react'
import { Form, Link, useRouter } from '@adonisjs/inertia/react'
import { usePage } from '@inertiajs/react'
import { Bot, LogOut, Palette, Shield, User, X } from 'lucide-react'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { Avatar } from '~/components/ui/avatar'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

const DESKTOP_QUERY = '(min-width: 768px)'

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(
    () => typeof window !== 'undefined' && window.matchMedia(DESKTOP_QUERY).matches
  )

  useEffect(() => {
    const media = window.matchMedia(DESKTOP_QUERY)
    const onChange = (event: MediaQueryListEvent) => setIsDesktop(event.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  return isDesktop
}

export default function SettingsShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const router = useRouter()
  const page = usePage()
  const user = page.props.user
  const assistantSummary = page.props.assistantSummary
  const displayName = user?.fullName?.trim() || user?.email || ''
  const isDesktop = useIsDesktop()

  const aside = (
    <aside className="flex flex-row items-center gap-2 border-b border-border p-3 md:h-full md:flex-col md:items-stretch md:border-b-0 md:border-e md:p-4">
      <div className="flex min-w-0 items-center gap-2.5 px-1 py-1 md:pb-3">
        {assistantSummary ? (
          <>
            <AssistantAvatar
              preset={assistantSummary.avatarPreset}
              size="md"
              status={assistantSummary.status.state}
              label={t('common.assistant.avatar.label')}
            />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-medium">{assistantSummary.name}</span>
            </div>
          </>
        ) : (
          <>
            <Avatar size="md">{user?.initials ?? ''}</Avatar>
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-medium">{displayName}</span>
            </div>
          </>
        )}
      </div>

      <nav aria-label={t('settings.title')} className="flex flex-row gap-1 md:flex-col">
        <Link
          route="settings.account.show"
          aria-current={page.url.startsWith('/settings/account') ? 'page' : undefined}
          className={cn(
            'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            page.url.startsWith('/settings/account')
              ? 'bg-accent text-accent-foreground'
              : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
          )}
        >
          <User aria-hidden="true" className="size-4 shrink-0" />
          {t('settings.nav.account')}
        </Link>
        <Link
          route="settings.security.show"
          aria-current={page.url.startsWith('/settings/security') ? 'page' : undefined}
          className={cn(
            'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            page.url.startsWith('/settings/security')
              ? 'bg-accent text-accent-foreground'
              : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
          )}
        >
          <Shield aria-hidden="true" className="size-4 shrink-0" />
          {t('settings.nav.security')}
        </Link>
        <Link
          route="settings.assistant.show"
          aria-current={page.url.startsWith('/settings/assistant') ? 'page' : undefined}
          className={cn(
            'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            page.url.startsWith('/settings/assistant')
              ? 'bg-accent text-accent-foreground'
              : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
          )}
        >
          <Bot aria-hidden="true" className="size-4 shrink-0" />
          {t('settings.nav.assistant')}
        </Link>
        <Link
          route="settings.appearance.show"
          aria-current={page.url.startsWith('/settings/appearance') ? 'page' : undefined}
          className={cn(
            'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            page.url.startsWith('/settings/appearance')
              ? 'bg-accent text-accent-foreground'
              : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
          )}
        >
          <Palette aria-hidden="true" className="size-4 shrink-0" />
          {t('settings.nav.appearance')}
        </Link>
      </nav>

      <div className="ms-auto md:mt-auto md:ms-0 md:pt-4">
        <Form route="session.destroy">
          <Button type="submit" variant="ghost" className="min-h-11 w-full justify-start gap-2">
            <LogOut aria-hidden="true" />
            {t('common.actions.signOut')}
          </Button>
        </Form>
      </div>
    </aside>
  )

  if (!isDesktop) {
    return (
      <div data-slot="settings-shell" className="flex w-full flex-col">
        {aside}
        <div className="flex min-w-0 flex-col gap-6 py-6">{children}</div>
      </div>
    )
  }

  return (
    <Dialog
      open={true}
      onOpenChange={(open) => {
        if (!open) {
          router.visit({ route: 'dashboard' })
        }
      }}
    >
      {/* bg-card!/backdrop-blur-none! override the shared DialogContent base glass surface so Settings stays solid (T106 UI-31 settings exception). */}
      <DialogContent
        data-slot="settings-shell"
        className="bg-card! backdrop-blur-none! h-[min(640px,85dvh)] max-w-4xl overflow-hidden rounded-xl p-0 shadow-elevation-3"
      >
        <DialogTitle className="sr-only">{t('settings.title')}</DialogTitle>
        <div className="grid h-full md:grid-cols-[14rem_1fr]">
          {aside}
          <div className="relative flex min-h-0 min-w-0 flex-col">
            <Link
              route="dashboard"
              aria-label={t('common.actions.close')}
              className="press absolute top-3 end-3 z-10 inline-flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4"
            >
              <X aria-hidden="true" />
            </Link>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
              {children}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
