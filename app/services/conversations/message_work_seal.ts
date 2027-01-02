import encryption from '@adonisjs/core/services/encryption'
import type { MessageWork } from '#contracts/message_work'

/** One purpose for each user, so a value moved to another account opens nothing. */
const purposeOf = (userId: string) => `message-work:${userId}`

/** Steps and thinking are stored encrypted only (P005 ACC-53, T301 AG-20). */
export function sealWork(userId: string, work: MessageWork): string {
  return encryption.encrypt(work, undefined, purposeOf(userId))
}

export function openWork(userId: string, sealed: string | null | undefined): MessageWork | null {
  return sealed ? encryption.decrypt<MessageWork>(sealed, purposeOf(userId)) : null
}

/** The note of a device step, until its session ends (T306 DC-19). */
export function sealNote(userId: string, note: string): string {
  return encryption.encrypt(note, undefined, purposeOf(userId))
}

export function openNote(userId: string, sealed: unknown): string | null {
  return typeof sealed === 'string' ? encryption.decrypt<string>(sealed, purposeOf(userId)) : null
}
