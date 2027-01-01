import { useEffect, useRef, useState } from 'react'
import { Check, Play, Square } from 'lucide-react'
import { PresetPicker } from '~/components/common/segmented'
import { Button } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'
import { voiceSample } from '~/lib/voice_samples'
import { VoicePlayer } from '~/lib/voice_sound'

const SAMPLE_RATE = 24_000
/** A provider with more voices than this gets a plain list. */
const MOST_TILES = 16

/**
 * The assistant's voice (P005 ACC-49): the default one, or one of those its
 * model speaks with, each heard before it is chosen. Listening plays a file,
 * so it costs nothing. The selection rides along as a hidden form field.
 */
export default function VoicePicker({
  name,
  value,
  voices,
  onChange,
}: {
  name: string
  value: string
  voices: readonly string[]
  onChange: (voice: string) => void
}) {
  const { t, locale } = useTranslation()
  const { heard, toggle } = useSample()
  const label = t('settings.assistant.voice.label')
  const defaultVoice = t('settings.assistant.voice.default')
  // One that is no longer offered speaks as the default.
  const selected = voices.includes(value) ? value : ''

  if (voices.length > MOST_TILES) {
    return (
      <PresetPicker
        id={name}
        name={name}
        label={label}
        value={selected}
        onChange={onChange}
        options={voices.map((voice) => ({ id: voice, label: voice }))}
        noneLabel={defaultVoice}
      />
    )
  }

  return (
    <div data-slot="voice-picker" className="flex w-full flex-col gap-2">
      <p className="text-sm font-medium">{label}</p>
      <p className="text-muted-foreground text-sm">{t('settings.assistant.voice.hint')}</p>
      <input type="hidden" name={name} value={selected} />
      <div
        role="radiogroup"
        aria-label={label}
        className="grid grid-cols-2 gap-2 pt-1 md:grid-cols-3"
      >
        {['', ...voices].map((voice) => {
          const isSelected = voice === selected
          const sample = voice && voiceSample(voice, locale)
          const isHeard = heard !== null && heard === sample
          return (
            <div
              key={voice}
              className={cn(
                'flex h-12 items-center gap-1 rounded-2xl ps-1 pe-1',
                isSelected
                  ? 'bg-brand-soft shadow-[inset_0_0_0_2px_var(--brand)]'
                  : 'bg-muted hover:bg-accent',
                !voice && 'col-span-full'
              )}
            >
              {sample && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t(
                    isHeard ? 'settings.assistant.voice.stop' : 'settings.assistant.voice.play',
                    { voice }
                  )}
                  onClick={() => toggle(sample)}
                >
                  {isHeard ? <Square aria-hidden="true" /> : <Play aria-hidden="true" />}
                </Button>
              )}
              <button
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => onChange(voice)}
                className="focus-visible:ring-ring flex h-full min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-xl px-2 text-start text-sm font-medium outline-none focus-visible:ring-2"
              >
                {voice ? (
                  <span dir="ltr" className="truncate capitalize">
                    {voice}
                  </span>
                ) : (
                  defaultVoice
                )}
                {isSelected && <Check className="text-brand size-4 shrink-0" aria-hidden="true" />}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Plays one sample at a time. */
function useSample() {
  const [heard, setHeard] = useState<string | null>(null)
  const player = useRef<VoicePlayer | null>(null)
  const wanted = useRef<string | null>(null)

  useEffect(
    () => () => {
      wanted.current = null
      player.current?.close()
      player.current = null
    },
    []
  )

  const stop = () => {
    wanted.current = null
    player.current?.drop()
    setHeard(null)
  }

  const toggle = async (sample: string) => {
    const isStopping = wanted.current === sample
    stop()
    if (isStopping) return
    wanted.current = sample
    setHeard(sample)
    // Made on the press: a browser plays no sound before one.
    player.current ??= new VoicePlayer(SAMPLE_RATE, () => {
      if (wanted.current && !player.current?.isPlaying) stop()
    })
    try {
      const response = await fetch(sample)
      const sound = await response.arrayBuffer()
      if (wanted.current === sample) player.current?.add(sound, 'file')
    } catch {
      if (wanted.current === sample) stop()
    }
  }

  return { heard, toggle }
}
