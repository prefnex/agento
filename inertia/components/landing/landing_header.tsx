import { Link } from '@adonisjs/inertia/react'
import { Menu } from 'lucide-react'
import Logo from '~/components/common/logo'
import StartLink, { useVisitor } from '~/components/landing/start_link'
import { Button, buttonVariants } from '~/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown_menu'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

export default function LandingHeader() {
  const { t } = useTranslation()
  const { signedIn, registrationOpen } = useVisitor()
  // With registration closed the primary button already is "sign in".
  const showSignIn = !signedIn && registrationOpen

  const sections = [
    { href: '#try', label: t('home.nav.how') },
    { href: '#services', label: t('home.nav.services') },
    { href: '#channels', label: t('home.nav.channels') },
    { href: '#ideas', label: t('home.nav.ideas') },
    { href: '#faq', label: t('home.nav.faq') },
  ]

  return (
    <header className="landing-header sticky top-0 z-20">
      <div className="relative mx-auto flex h-18 w-full max-w-7xl items-center justify-between gap-2 px-4 sm:px-6 lg:grid lg:h-20 lg:grid-cols-[1fr_auto_1fr]">
        <div className="flex items-center gap-2">
          <Logo size={28} />
          <span className="text-lg font-semibold tracking-tight">{t('common.product.name')}</span>
        </div>

        <nav aria-label={t('home.nav.label')} className="hidden items-center gap-1 lg:flex">
          {sections.map((section) => (
            <a
              key={section.href}
              href={section.href}
              className={cn(buttonVariants({ variant: 'ghost' }), 'px-3.5 text-base font-normal')}
            >
              {section.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-1 lg:justify-self-end">
          {showSignIn ? (
            <Link
              route="session.create"
              className={cn(buttonVariants({ variant: 'ghost' }), 'hidden sm:inline-flex')}
            >
              {t('home.actions.signIn')}
            </Link>
          ) : null}
          <StartLink />

          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="lg:hidden"
                  aria-label={t('home.nav.menu')}
                />
              }
            >
              <Menu className="size-5" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={8} className="min-w-56">
              {sections.map((section) => (
                <DropdownMenuItem
                  key={section.href}
                  className="text-base"
                  render={<a href={section.href} />}
                >
                  {section.label}
                </DropdownMenuItem>
              ))}
              {showSignIn ? (
                <DropdownMenuItem
                  className="text-base sm:hidden"
                  render={<Link route="session.create" />}
                >
                  {t('home.actions.signIn')}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  )
}
