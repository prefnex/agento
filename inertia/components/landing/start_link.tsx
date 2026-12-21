import { usePage } from '@inertiajs/react'
import { Link } from '@adonisjs/inertia/react'
import { MessageCircle } from 'lucide-react'
import { buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

/** What the visitor can do from the landing page (K092). */
export function useVisitor() {
  const page = usePage<{ registrationOpen?: boolean }>()
  return {
    signedIn: Boolean(page.props.user),
    registrationOpen: page.props.registrationOpen ?? true,
  }
}

/**
 * The page's one primary action: a signed-in visitor opens their chats, a guest
 * creates an account, or signs in when registration is closed.
 */
export default function StartLink({ size = 'default' }: { size?: 'default' | 'lg' }) {
  const { t } = useTranslation()
  const { signedIn, registrationOpen } = useVisitor()
  const className = cn(buttonVariants({ variant: 'default', size }))

  if (signedIn) {
    return (
      <Link route="chats.index" className={className}>
        <MessageCircle aria-hidden="true" />
        {t('home.actions.openChats')}
      </Link>
    )
  }

  if (!registrationOpen) {
    return (
      <Link route="session.create" className={className}>
        {t('home.actions.signIn')}
      </Link>
    )
  }

  return (
    <Link route="new_account.create" className={className}>
      {t('home.actions.createAccount')}
    </Link>
  )
}
