import * as React from 'react'
import { cn } from '~/lib/utils'

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'flex min-h-24 w-full min-w-0 resize-y rounded-md border border-transparent bg-muted px-4 py-3 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-transparent focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive md:text-sm',
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
