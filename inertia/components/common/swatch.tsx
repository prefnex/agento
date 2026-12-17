import { Check } from 'lucide-react'
import { cn } from '~/lib/utils'

export type AccentPreset = 'blue' | 'violet' | 'teal' | 'green' | 'orange' | 'pink' | 'graphite'

export default function Swatch({
  accent,
  label,
  selected = false,
  onSelect,
  className,
}: {
  accent: AccentPreset
  label: string
  selected?: boolean
  onSelect: (accent: AccentPreset) => void
  className?: string
}) {
  return (
    <button
      type="button"
      data-slot="swatch"
      data-accent={accent}
      aria-label={label}
      aria-pressed={selected}
      onClick={() => onSelect(accent)}
      className={cn(
        'press inline-flex size-11 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        className
      )}
    >
      <span
        className={cn(
          'flex size-8 items-center justify-center rounded-full bg-(--brand-light) text-primary-foreground transition-shadow dark:bg-(--brand-dark)',
          selected && 'ring-2 ring-ring ring-offset-2 ring-offset-card'
        )}
      >
        {selected && <Check className="size-4" aria-hidden="true" />}
      </span>
    </button>
  )
}
