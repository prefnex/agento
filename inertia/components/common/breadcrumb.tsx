import { Fragment } from 'react'
import { Link } from '@adonisjs/inertia/react'
import { ChevronRight } from 'lucide-react'
import type { routes } from '@generated/registry'
import { cn } from '~/lib/utils'

export type BreadcrumbRouteName = keyof typeof routes

export interface BreadcrumbItem {
  label: string
  route?: BreadcrumbRouteName
}

export default function Breadcrumb({
  items,
  ariaLabel,
  className,
}: {
  items: BreadcrumbItem[]
  ariaLabel: string
  className?: string
}) {
  return (
    <nav aria-label={ariaLabel} className={className}>
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
        {items.map((item, index) => {
          const isLast = index === items.length - 1

          return (
            <Fragment key={`${item.label}-${index}`}>
              {index > 0 ? (
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />
              ) : null}
              <li>
                {item.route && !isLast ? (
                  <Link
                    route={item.route}
                    className={cn(
                      'inline-flex min-h-11 items-center rounded-md px-1 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
                    )}
                  >
                    {item.label}
                  </Link>
                ) : (
                  <span
                    aria-current={isLast ? 'page' : undefined}
                    className={cn(
                      'inline-flex min-h-11 items-center px-1',
                      isLast && 'font-medium text-foreground'
                    )}
                  >
                    {item.label}
                  </span>
                )}
              </li>
            </Fragment>
          )
        })}
      </ol>
    </nav>
  )
}
