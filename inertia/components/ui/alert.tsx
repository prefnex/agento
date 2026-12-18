import * as React from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '~/lib/utils'

const alertVariants = cva('flex items-start gap-3 rounded-xl p-4 text-sm', {
  variants: {
    variant: {
      info: 'bg-muted text-foreground',
      warning: 'bg-warning-soft text-warning',
      destructive: 'bg-destructive-soft text-destructive',
      success: 'bg-success-soft text-success',
    },
  },
  defaultVariants: {
    variant: 'info',
  },
})

const defaultIcons = {
  info: <Info aria-hidden="true" className="size-4" />,
  warning: <TriangleAlert aria-hidden="true" className="size-4" />,
  destructive: <CircleAlert aria-hidden="true" className="size-4" />,
  success: <CircleCheck aria-hidden="true" className="size-4" />,
} as const

function Alert({
  className,
  variant = 'info',
  icon,
  children,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants> & { icon?: React.ReactNode }) {
  const resolvedVariant = variant ?? 'info'

  return (
    <div
      data-slot="alert"
      data-variant={resolvedVariant}
      role={resolvedVariant === 'destructive' ? 'alert' : 'status'}
      className={cn(alertVariants({ variant: resolvedVariant }), className)}
      {...props}
    >
      <span className="mt-0.5 shrink-0 [&>svg]:size-4">
        {icon ?? defaultIcons[resolvedVariant]}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>
    </div>
  )
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div data-slot="alert-title" className={cn('font-medium leading-snug', className)} {...props} />
  )
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-description"
      className={cn('text-sm leading-normal', className)}
      {...props}
    />
  )
}

export { Alert, AlertTitle, AlertDescription, alertVariants }
