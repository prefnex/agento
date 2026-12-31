/** Why a voice conversation ended; the client tells the user (T308 LVC-14). */
export type VoiceEndReason =
  /** The user ended it. */
  | 'user'
  /** Nobody spoke for two minutes (P005 ACC-39). */
  | 'idle'
  /** The voice allowance ended (P005 ACC-42). */
  | 'allowance'
  /** The model or the connection to it failed. */
  | 'failed'
  /** The server is restarting. */
  | 'restart'
  /** The device was signed out. */
  | 'signed_out'
  /** The ticket was used, has expired or was never given. */
  | 'refused'

export type VoiceLinkEvent =
  /** Speak now. Both sides send 16-bit mono PCM at this rate. */
  | { type: 'ready'; sampleRate: number }
  /** Stop playing at once and listen (LVC-05). */
  | { type: 'user-speaking' }
  | { type: 'user-silent' }
  | { type: 'answer-done' }
  /** The assistant started or finished working on a request; its answer comes after. */
  | { type: 'working'; on: boolean }
  /** The next binary message is a whole file of this type, and not PCM. */
  | { type: 'clip'; mimeType: string }

/** The client's side of one conversation, whatever carries it. */
export interface VoiceLink {
  sendAudio(audio: Buffer): void
  sendEvent(event: VoiceLinkEvent): void
  end(reason: VoiceEndReason): void
}

/** What the client's side hands over once its ticket is accepted. */
export interface VoiceLinkHandler {
  hear(audio: Buffer): void
  end(reason: VoiceEndReason): void
}
