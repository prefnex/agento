import type { ReactNode } from 'react'
import { Card } from '~/components/ui/card'
import { cn } from '~/lib/utils'

/**
 * Empty state (components.md §1.4): centered in a card — the icon
 * (`size-12`) inside a `bg-muted size-20` circle, a `text-lg`
 * title, one sentence, and the primary first-step action as
 * children. All copy arrives translated through props (LNG-01);
 * the icon node is decorative (`aria-hidden` on the circle).
 */
export default function EmptyState({
  icon,
  title,
  description,
  className,
  children,
}: {
  icon: ReactNode
  title: string
  description?: string
  className?: string
  children?: ReactNode
}) {
  return (
    <Card data-slot="empty-state" className={cn('items-center gap-3 py-10 text-center', className)}>
      <span
        aria-hidden="true"
        className="flex size-20 items-center justify-center rounded-full bg-muted text-muted-foreground"
      >
        {icon}
      </span>
      <p className="text-lg font-medium">{title}</p>
      {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      {children}
    </Card>
  )
}
