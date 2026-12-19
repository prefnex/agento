import { useRouter } from '@adonisjs/inertia/react'
import { Ellipsis, LogOut, Settings } from 'lucide-react'
import { useSettingsOverlay } from '~/components/common/settings_overlay_provider'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown_menu'
import { useTranslation } from '~/hooks/use_translation'

export default function MoreMenu({ triggerClassName }: { triggerClassName?: string }) {
  const { t } = useTranslation()
  const router = useRouter()
  const { openSettings } = useSettingsOverlay()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={triggerClassName}
        aria-label={t('common.nav.more')}
        title={t('common.nav.more')}
      >
        <Ellipsis aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start">
        <DropdownMenuItem onClick={() => openSettings()}>
          <Settings aria-hidden="true" />
          {t('common.nav.settings')}
          <span className="ms-auto ps-6 text-xs text-muted-foreground" dir="ltr">
            Ctrl+,
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => router.post({ route: 'session.destroy' })}>
          <LogOut aria-hidden="true" />
          {t('common.actions.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
