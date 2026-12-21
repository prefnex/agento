import type { ReactNode } from 'react'
import { cn } from '~/lib/utils'

export default function SectionHeading({
  title,
  children,
  className,
}: {
  title: string
  children?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-4', className)}>
      <h2 className="text-3xl leading-snug font-semibold tracking-tight text-balance lg:text-4xl lg:leading-snug xl:text-5xl xl:leading-snug">
        {title}
      </h2>
      {children ? (
        <p className="max-w-xl text-lg leading-relaxed text-pretty text-muted-foreground">
          {children}
        </p>
      ) : null}
    </div>
  )
}
