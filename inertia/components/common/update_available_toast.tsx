import { useEffect } from 'react'
import { usePage } from '@inertiajs/react'
import { useRouter } from '@adonisjs/inertia/react'
import { toast } from 'sonner'
import { useTranslation } from '~/hooks/use_translation'

const DISMISSED_KEY_PREFIX = 'agento:update-dismissed:'
const TOAST_ID = 'available-update'

interface AvailableUpdateProp {
  currentVersion: string
  latestVersion: string
  releaseUrl: string
  isPrerelease: boolean
}

/**
 * K075 (OSS-10): notifies active `instance_admin` users when a newer
 * public Agento release is cached from GitHub Releases. Dismissal is
 * persisted per version in `localStorage`, so dismissing one release
 * hides it permanently while a newer future version notifies again.
 * Regular users never receive `availableUpdate` and never see this.
 */
export default function UpdateAvailableToast() {
  const { t } = useTranslation()
  const router = useRouter()
  const page = usePage()
  const update = page.props.availableUpdate as AvailableUpdateProp | undefined

  useEffect(() => {
    if (!update?.latestVersion) {
      return
    }
    const dismissalKey = `${DISMISSED_KEY_PREFIX}${update.latestVersion}`
    let dismissed = false
    try {
      dismissed = localStorage.getItem(dismissalKey) !== null
    } catch {
      dismissed = false
    }
    if (dismissed) {
      return
    }

    const rememberDismissal = () => {
      try {
        localStorage.setItem(dismissalKey, '1')
      } catch {
        // Storage unavailable (private mode): toast may show again next load.
      }
    }

    toast.info(t('settings.system.update.toastMessage', { version: `v${update.latestVersion}` }), {
      id: TOAST_ID,
      description: t('settings.system.update.toastDescription', {
        current: `v${update.currentVersion}`,
        latest: `v${update.latestVersion}`,
      }),
      action: {
        label: t('settings.system.update.toastAction'),
        onClick: () => {
          rememberDismissal()
          router.visit({ route: 'settings.system.show' })
        },
      },
      onDismiss: rememberDismissal,
    })
  }, [update, t, router])

  return null
}
