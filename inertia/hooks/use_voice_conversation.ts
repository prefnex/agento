import { useCallback, useEffect, useRef, useState } from 'react'
import { VoiceCall, type VoiceEnding, type VoicePhase } from '~/lib/voice_call'
import type { SoundMeter } from '~/lib/voice_sound'

export interface VoiceConversationState {
  /** Null when no conversation is open. */
  phase: VoicePhase | null
  isMuted: boolean
  /** Why the last one ended, unless the user ended it. */
  ending: VoiceEnding | null
  clearEnding: () => void
  start: () => void
  end: () => void
  toggleMute: () => void
  meter: () => SoundMeter | null
}

/** A voice conversation in one chat (P005 ACC-38). It ends with the page or the chat. */
export function useVoiceConversation(conversationId: string): VoiceConversationState {
  const call = useRef<VoiceCall | null>(null)
  const [phase, setPhase] = useState<VoicePhase | null>(null)
  const [isMuted, setIsMuted] = useState(false)
  const [ending, setEnding] = useState<VoiceEnding | null>(null)

  const start = useCallback(() => {
    if (call.current) return
    setEnding(null)
    setIsMuted(false)
    setPhase('connecting')
    call.current = new VoiceCall(conversationId, setPhase, (result) => {
      call.current = null
      setPhase(null)
      setEnding(result.reason === 'user' ? null : result)
    })
    void call.current.start()
  }, [conversationId])

  useEffect(
    () => () => {
      call.current?.end()
      setEnding(null)
    },
    [conversationId]
  )

  const end = useCallback(() => call.current?.end(), [])
  const clearEnding = useCallback(() => setEnding(null), [])
  const toggleMute = useCallback(() => {
    call.current?.mute(!isMuted)
    setIsMuted(!isMuted)
  }, [isMuted])
  const meter = useCallback(() => call.current?.meter() ?? null, [])

  return { phase, isMuted, ending, clearEnding, start, end, toggleMute, meter }
}
