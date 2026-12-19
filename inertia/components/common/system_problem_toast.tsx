import { useEffect, useMemo } from 'react'
import { usePage } from '@inertiajs/react'
import { useRouter } from '@adonisjs/inertia/react'
import { toast } from 'sonner'
import { useTranslation } from '~/hooks/use_translation'

const DISMISSED_KEY_PREFIX = 'agento-system-problems-dismissed-'
const TOAST_ID = 'system-problems'

/**
 * K059: the instance admin's dashboard warning when live system
 * checks report problems (`systemProblems` shared prop — present
 * only for instance admins, see InertiaMiddleware). Fires once per
 * browser session per problem SET: the dismissal key carries a
 * signature of the sorted problem keys (K059-R5), so a changed set
 * (a problem fixed or a new one appearing, even at the same count)
 * toasts again, while the same set stays dismissed. Dismissing (or
 * following the action to the System status page) writes the key.
 * Non-admins never receive the prop and never see this.
 */
export default function SystemProblemToast() {
  const { t } = useTranslation()
  const router = useRouter()
  const page = usePage()
  const problems = page.props.systemProblems
  const count = problems?.count ?? 0
  const signature = useMemo(
    () =>
      (problems?.items ?? [])
        .map((item) => item.key)
        .sort()
        .join(','),
    [problems]
  )
  const description = useMemo(
    () => (problems?.items ?? []).map((item) => t(item.labelKey)).join(' · ') || undefined,
    [problems, t]
  )

  useEffect(() => {
    if (count <= 0 || !signature) {
      return
    }
    const dismissalKey = `${DISMISSED_KEY_PREFIX}${signature}`
    let dismissed = false
    try {
      dismissed = sessionStorage.getItem(dismissalKey) !== null
    } catch {
      dismissed = false
    }
    if (dismissed) {
      return
    }

    const rememberDismissal = () => {
      try {
        sessionStorage.setItem(dismissalKey, '1')
      } catch {
        // Storage unavailable (private mode): the toast reappears next load.
      }
    }

    toast.warning(t('settings.system.toast.message', { count }), {
      id: TOAST_ID,
      description,
      action: {
        label: t('settings.system.toast.action'),
        onClick: () => {
          rememberDismissal()
          router.visit({ route: 'settings.system.show' })
        },
      },
      onDismiss: rememberDismissal,
    })
  }, [count, signature, description, t, router])

  return null
}
