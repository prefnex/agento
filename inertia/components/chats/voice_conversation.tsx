import { useEffect, useRef } from 'react'
import { Mic, MicOff, X } from 'lucide-react'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { Button } from '~/components/ui/button'
import type { VoiceConversationState } from '~/hooks/use_voice_conversation'
import { useTranslation } from '~/hooks/use_translation'
import { prefersReducedMotion } from '~/lib/theme_preview'
import { cn } from '~/lib/utils'

const BARS = 12

/**
 * An open voice conversation, in the place of the text box (P005 ACC-38,
 * screens.md §3.4). Rings close in on the character while he listens and
 * leave him while he speaks, both as strong as the real sound, which goes
 * straight to CSS and never through React state. With reduced motion the
 * shapes are still and the words say the state.
 */
export default function VoiceConversation({
  voice,
  avatarPreset,
  lastSaid,
}: {
  voice: VoiceConversationState
  avatarPreset: string | null
  /** What was said last, by either side. */
  lastSaid: string | null
}) {
  const { t } = useTranslation()
  const { phase, isMuted, meter } = voice
  const panelRef = useRef<HTMLDivElement | null>(null)
  const barsRef = useRef<HTMLDivElement | null>(null)
  const isHearing = phase === 'listening' && !isMuted

  // The button that opened it is gone: the keyboard goes on from here.
  useEffect(() => panelRef.current?.focus({ preventScroll: true }), [])

  useEffect(() => {
    const panel = panelRef.current
    if (!panel || prefersReducedMotion()) return
    let frame = 0
    let level = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const sound = meter()
      const now = sound?.level() ?? 0
      level += (now - level) * (now > level ? 0.5 : 0.15)
      panel.style.setProperty('--voice-level', level.toFixed(3))
      const bands = isHearing ? sound?.bands(BARS) : undefined
      Array.from(barsRef.current?.children ?? []).forEach((bar, index) => {
        ;(bar as HTMLElement).style.transform = `scaleY(${Math.max(0.14, bands?.[index] ?? 0)})`
      })
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [meter, isHearing])

  const status = isMuted && phase === 'listening' ? 'muted' : (phase ?? 'connecting')

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="group"
      aria-label={t('conversations.voice.label')}
      className="flex flex-col items-center px-3 pt-8 pb-1 text-center outline-none"
    >
      <div
        aria-hidden="true"
        className={cn(
          'voice-stage relative mb-6 size-26',
          phase === 'speaking' && 'talk',
          isHearing && 'hear'
        )}
      >
        <span className="voice-ring" />
        <span className="voice-ring" />
        <span className="voice-ring" />
        <div className="voice-who relative">
          <AssistantAvatar
            preset={avatarPreset ?? ''}
            size={104}
            status={phase === 'thinking' || phase === 'connecting' ? 'working' : 'idle'}
            talking={phase === 'speaking'}
          />
        </div>
      </div>
      <p role="status" className="text-foreground text-sm font-medium">
        {t(`conversations.voice.state.${status}`)}
      </p>
      <p dir="auto" className="text-muted-foreground line-clamp-2 min-h-12 max-w-md text-sm">
        {lastSaid}
      </p>
      <div className="mt-2 flex items-center justify-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="icon"
          aria-pressed={isMuted}
          aria-label={t('conversations.voice.mute')}
          title={t(isMuted ? 'conversations.voice.unmute' : 'conversations.voice.mute')}
          onClick={voice.toggleMute}
        >
          {isMuted ? (
            <MicOff className="text-destructive size-5" aria-hidden="true" />
          ) : (
            <Mic className="size-5" aria-hidden="true" />
          )}
        </Button>
        <div
          ref={barsRef}
          aria-hidden="true"
          className={cn(
            'text-foreground flex h-8 w-24 items-center justify-between transition-opacity',
            !isHearing && 'opacity-30'
          )}
        >
          {Array.from({ length: BARS }, (_, index) => (
            <span
              key={index}
              className="h-full w-1 rounded-full bg-current"
              style={{ transform: 'scaleY(0.14)' }}
            />
          ))}
        </div>
        <Button
          type="button"
          variant="destructive"
          size="icon"
          aria-label={t('conversations.voice.end')}
          title={t('conversations.voice.end')}
          onClick={voice.end}
        >
          <X className="size-5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
