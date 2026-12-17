import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '~/lib/utils'

export default function PageHeader({
  title,
  actions,
  className,
}: {
  title: string
  actions?: ReactNode
  className?: string
}) {
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <header
      data-scrolled={scrolled ? 'true' : 'false'}
      className={cn(
        'sticky top-4 z-10 flex flex-wrap items-center justify-between gap-4 rounded-2xl transition-colors',
        scrolled ? 'glass-thin px-5 py-3' : 'py-1',
        className
      )}
    >
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}
