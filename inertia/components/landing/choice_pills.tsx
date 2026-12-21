import type { ReactNode } from 'react'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle_group'

/** Pick one of a few named examples; the content under it follows the choice. */
export default function ChoicePills({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string; icon?: ReactNode }[]
}) {
  return (
    <ToggleGroup
      aria-label={label}
      value={[value]}
      onValueChange={(values) => {
        const next = values[0]
        if (next !== undefined) onChange(next)
      }}
      className="w-full flex-wrap gap-2 bg-transparent p-0"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          size="lg"
          className="gap-2.5 bg-muted text-base aria-pressed:bg-brand-soft aria-pressed:shadow-none aria-pressed:ring-2 aria-pressed:ring-brand"
        >
          {option.icon}
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
