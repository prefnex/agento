import * as React from 'react'
import { Card } from '~/components/ui/card'
import { cn } from '~/lib/utils'

function GroupedList({
  title,
  description,
  className,
  children,
}: {
  title?: React.ReactNode
  description?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <section data-slot="grouped-list" className={cn('flex flex-col gap-2', className)}>
      {title ? (
        <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {title}
        </h2>
      ) : null}
      {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      <Card className="gap-0 overflow-hidden p-0">
        <div className="divide-y divide-border">{children}</div>
      </Card>
    </section>
  )
}

function GroupedListRow({ className, children, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="grouped-list-row"
      className={cn('flex min-h-14 items-center justify-between gap-4 px-4 py-3', className)}
      {...props}
    >
      {children}
    </div>
  )
}

export { GroupedList, GroupedListRow }
