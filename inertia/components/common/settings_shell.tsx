import { useEffect, useState } from 'react'
import { Form, Link } from '@adonisjs/inertia/react'
import { Head, usePage } from '@inertiajs/react'
import {
  Activity,
  BadgeCheck,
  Bot,
  KeyRound,
  LogOut,
  Palette,
  Send,
  Shield,
  ShieldCheck,
  User,
  Puzzle,
  X,
} from 'lucide-react'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { Avatar } from '~/components/ui/avatar'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog'
import AccountSettings from '~/pages/settings/account'
import SecuritySettings from '~/pages/settings/security'
import AssistantSettings from '~/pages/settings/assistant'
import AppearanceSettings from '~/pages/settings/appearance'
import ApprovalsSettings from '~/pages/settings/approvals'
import SecretsSettings from '~/pages/settings/secrets'
import ChannelsSettings from '~/pages/settings/channels'
import SystemSettings from '~/pages/settings/system'
import PrivacySettings from '~/pages/settings/privacy'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'

export type SettingsSection =
  | 'account'
  | 'security'
  | 'assistant'
  | 'appearance'
  | 'approvals'
  | 'secrets'
  | 'channels'
  | 'privacy'
  | 'system'

const SETTINGS_SECTIONS: SettingsSection[] = [
  'account',
  'security',
  'assistant',
  'appearance',
  'approvals',
  'secrets',
  'channels',
  'privacy',
  'system',
]

export function settingsSectionFromProps(
  props: Record<string, unknown>
): SettingsSection | undefined {
  const value = props.settingsSection
  return typeof value === 'string' && (SETTINGS_SECTIONS as string[]).includes(value)
    ? (value as SettingsSection)
    : undefined
}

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

const TITLE_KEYS: Record<SettingsSection, string> = {
  account: 'settings.title',
  security: 'settings.security.title',
  assistant: 'settings.assistant.title',
  appearance: 'settings.appearance.title',
  approvals: 'settings.approvals.title',
  secrets: 'settings.secrets.title',
  channels: 'settings.channels.title',
  privacy: 'settings.privacy.title',
  system: 'settings.system.title',
}

const NAV_ITEMS: Array<{
  section: SettingsSection
  labelKey: string
  icon: typeof User
}> = [
  { section: 'account', labelKey: 'settings.nav.account', icon: User },
  { section: 'security', labelKey: 'settings.nav.security', icon: Shield },
  { section: 'assistant', labelKey: 'settings.nav.assistant', icon: Bot },
  { section: 'appearance', labelKey: 'settings.nav.appearance', icon: Palette },
  { section: 'approvals', labelKey: 'settings.nav.approvals', icon: BadgeCheck },
  { section: 'secrets', labelKey: 'settings.nav.secrets', icon: KeyRound },
  { section: 'channels', labelKey: 'settings.nav.channels', icon: Send },
  { section: 'privacy', labelKey: 'settings.nav.privacy', icon: ShieldCheck },
  { section: 'system', labelKey: 'settings.nav.system', icon: Activity },
]

interface SettingsShellProps {
  open: boolean
  section: SettingsSection
  onOpenChange: (open: boolean) => void
  onSectionChange: (section: SettingsSection) => void
}

export default function SettingsShell({
  open,
  section,
  onOpenChange,
  onSectionChange,
}: SettingsShellProps) {
  const { t } = useTranslation()
  const page = usePage()
  const user = page.props.user
  const assistantSummary = page.props.assistantSummary
  const displayName = user?.fullName?.trim() || user?.email || ''
  const isDesktop = useIsDesktop()

  // K033: the active panel renders from the shared `settingsData` prop
  // for the locally selected section. While it is absent (share failed
  // server-side) render nothing inside the dialog body instead of
  // crashing on undefined panel props.
  const sectionData = page.props.settingsData?.[section]
  const panel = !sectionData ? null : section === 'account' ? (
    <AccountSettings {...(sectionData as unknown as Data.Settings.AccountSettings)} />
  ) : section === 'security' ? (
    <SecuritySettings {...(sectionData as unknown as Data.Settings.SecuritySettings)} />
  ) : section === 'assistant' ? (
    <AssistantSettings {...(sectionData as unknown as Data.Personalization.AssistantProfile)} />
  ) : section === 'approvals' ? (
    <ApprovalsSettings {...(sectionData as unknown as Data.Approvals.StandingApprovals)} />
  ) : section === 'secrets' ? (
    <SecretsSettings {...(sectionData as unknown as Data.Secrets.UserSecrets)} />
  ) : section === 'channels' ? (
    <ChannelsSettings {...(sectionData as unknown as Data.Channels.ChannelSettings)} />
  ) : section === 'privacy' ? (
    <PrivacySettings {...(sectionData as unknown as Data.Privacy.PrivacySettings)} />
  ) : section === 'system' ? (
    <SystemSettings {...(sectionData as unknown as Data.System.SystemSettings)} />
  ) : (
    <AppearanceSettings {...(sectionData as unknown as Data.Appearance.UserAppearance)} />
  )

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
        {NAV_ITEMS.filter(
          // K059: the System section exists only for instance admins —
          // the server sends its data (`settingsData.system`) only to
          // them, and the nav follows that signal.
          (item) => item.section !== 'system' || Boolean(page.props.settingsData?.system)
        ).map(({ section: itemSection, labelKey, icon: Icon }) => (
          <button
            key={itemSection}
            type="button"
            onClick={() => onSectionChange(itemSection)}
            aria-current={section === itemSection ? 'page' : undefined}
            className={cn(
              'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              section === itemSection
                ? 'bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            )}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            {t(labelKey)}
          </button>
        ))}

        {/* K152: enabled packages' settings entries (EXT-17) link to their
            own pages; absent when no package is enabled. */}
        {(page.props.extensionSettingsEntries ?? []).map((entry) => (
          <Link
            key={entry.key}
            route={entry.routeName as 'extensions.page.show'}
            routeParams={(entry.routeParams ?? { key: entry.key }) as { key: string }}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <Puzzle aria-hidden="true" className="size-4 shrink-0" />
            {t(entry.labelKey)}
          </Link>
        ))}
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

  // The panels' old per-page `<Head>` titles moved here (K031-R1): the
  // page underneath always sets its own title, so while the overlay is
  // open the shell carries the active section's title instead.
  const titleHead = open ? <Head key={section} title={t(TITLE_KEYS[section])} /> : null

  const closeButton = (
    <button
      type="button"
      onClick={() => onOpenChange(false)}
      aria-label={t('common.actions.close')}
      className="press absolute top-3 end-3 z-10 inline-flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4"
    >
      <X aria-hidden="true" />
    </button>
  )

  if (!isDesktop) {
    if (!open) {
      return null
    }
    return (
      <>
        {titleHead}
        <div data-slot="settings-shell" className="fixed inset-0 z-50 flex flex-col bg-card">
          {aside}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {closeButton}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
              {panel}
            </div>
          </div>
        </div>
      </>
    )
  }

  return (
    <>
      {titleHead}
      <Dialog open={open} onOpenChange={onOpenChange}>
        {/* K032: the panel surface is the shared DialogContent base glass-thick
            (T106 UI-31 as amended); the flat dim backdrop from K028 stays. */}
        <DialogContent
          data-slot="settings-shell"
          className="h-[min(640px,85dvh)] max-w-4xl overflow-hidden rounded-xl p-0 shadow-elevation-3"
        >
          <DialogTitle className="sr-only">{t('settings.title')}</DialogTitle>
          <div className="grid h-full md:grid-cols-[14rem_1fr]">
            {aside}
            <div className="relative flex min-h-0 min-w-0 flex-col">
              {closeButton}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
                {panel}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
