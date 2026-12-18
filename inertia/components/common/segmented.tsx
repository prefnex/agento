import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle_group'
import { Field, FieldLabel } from '~/components/ui/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'

/** components.md §1.1: segmented for ≤4 total choices, select for ≥5. */
export const SEGMENTED_MAX_CHOICES = 4

export function usesSegmentedPicker(totalChoices: number): boolean {
  return totalChoices <= SEGMENTED_MAX_CHOICES
}

const NONE_VALUE = '__none__'

/**
 * Preset picker shared by the assistant settings and admin defaults
 * screens. The choice count includes the "None" option: segmented when
 * the total is ≤4, `ui/select` when ≥5 (components.md §1.1).
 */
export function PresetPicker({
  id,
  name,
  label,
  value,
  onChange,
  options,
  noneLabel,
}: {
  id: string
  name: string
  label: string
  value: string | null
  onChange: (value: string) => void
  options: { id: string; label: string }[]
  noneLabel: string
}) {
  const selected = value ?? ''

  if (usesSegmentedPicker(options.length + 1)) {
    const segmentedOptions: SegmentedOption[] = [
      { value: '', label: noneLabel },
      ...options.map((option) => ({ value: option.id, label: option.label })),
    ]
    return (
      <Field>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <Segmented
          name={name}
          value={selected}
          onChange={onChange}
          options={segmentedOptions}
          ariaLabel={label}
        />
      </Field>
    )
  }

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <input type="hidden" name={name} value={selected} />
      <Select
        value={selected === '' ? NONE_VALUE : selected}
        onValueChange={(next) => onChange(next === null || next === NONE_VALUE ? '' : next)}
        items={[
          { value: NONE_VALUE, label: noneLabel },
          ...options.map((option) => ({ value: option.id, label: option.label })),
        ]}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE_VALUE}>{noneLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

export interface SegmentedOption {
  value: string
  label: string
}

/**
 * Single-choice segmented control (components.md §1.1): wraps the styled
 * `ui/toggle-group` pill track; the active item sits on `bg-card` with
 * `shadow-elevation-1`. For a choice of 2–4 options only — use `ui/select`
 * for 5 or more.
 */
export default function Segmented({
  name,
  value,
  onChange,
  options,
  ariaLabel,
  disabled,
}: {
  name?: string
  value: string
  onChange: (value: string) => void
  options: SegmentedOption[]
  ariaLabel?: string
  disabled?: boolean
}) {
  return (
    <>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <ToggleGroup
        aria-label={ariaLabel}
        value={[value]}
        onValueChange={(values) => {
          const next = values[0]
          if (next !== undefined && next !== value) {
            onChange(next)
          }
        }}
      >
        {options.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            disabled={disabled}
            className="rounded-pill aria-pressed:bg-card aria-pressed:shadow-elevation-1 data-[state=on]:bg-card data-[state=on]:shadow-elevation-1"
          >
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </>
  )
}
