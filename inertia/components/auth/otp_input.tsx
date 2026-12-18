import { useRef, useState } from 'react'
import { Input } from '~/components/ui/input'

const CODE_LENGTH = 6

/**
 * Six auto-advancing digit boxes for a TOTP code (ACC-08, LNG-22,
 * screens.md §3.1): typing moves focus forward, backspace on an empty
 * box moves back, and pasting a full code fills every box. The boxes
 * always render LTR with tabular numbers; the joined code travels in a
 * hidden field named `name`, so it submits like any other form field.
 */
export default function OtpInput({
  id,
  name,
  invalid = false,
  describedById,
  autoFocus = false,
  disabled = false,
  getDigitLabel,
}: {
  id?: string
  name: string
  invalid?: boolean
  describedById?: string
  autoFocus?: boolean
  disabled?: boolean
  getDigitLabel?: (index: number) => string
}) {
  const [digits, setDigits] = useState<string[]>(Array.from({ length: CODE_LENGTH }, () => ''))
  const refs = useRef<Array<HTMLInputElement | null>>([])

  const focusBox = (index: number) => {
    const clamped = Math.max(0, Math.min(index, CODE_LENGTH - 1))
    refs.current[clamped]?.focus()
    refs.current[clamped]?.select()
  }

  const fillFrom = (start: number, raw: string) => {
    const extracted = raw.replace(/\D/g, '')
    if (extracted.length === 0) {
      return
    }

    setDigits((current) => {
      const next = [...current]
      for (let offset = 0; offset < extracted.length && start + offset < CODE_LENGTH; offset++) {
        next[start + offset] = extracted[offset]
      }
      return next
    })
    focusBox(start + extracted.length)
  }

  return (
    <div dir="ltr" className="flex justify-center gap-2">
      <input type="hidden" name={name} value={digits.join('')} />
      {digits.map((digit, index) => (
        <Input
          key={index}
          ref={(element) => {
            refs.current[index] = element
          }}
          id={index === 0 ? id : undefined}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          autoFocus={autoFocus && index === 0}
          disabled={disabled}
          aria-label={getDigitLabel?.(index)}
          aria-invalid={invalid ? 'true' : 'false'}
          aria-describedby={describedById}
          className="size-12 text-center text-lg tabular-nums"
          value={digit}
          onChange={(event) => {
            const raw = event.target.value
            if (raw.length > 1) {
              fillFrom(index, raw)
              return
            }
            const next = [...digits]
            next[index] = raw.replace(/\D/g, '')
            setDigits(next)
            if (raw !== '' && index < CODE_LENGTH - 1) {
              focusBox(index + 1)
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && digits[index] === '' && index > 0) {
              focusBox(index - 1)
            }
          }}
          onPaste={(event) => {
            event.preventDefault()
            fillFrom(index, event.clipboardData.getData('text'))
          }}
          onFocus={(event) => event.target.select()}
        />
      ))}
    </div>
  )
}
