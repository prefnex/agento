import { DateTime } from 'luxon'
import type { AssistantDocumentTexts } from '#services/personalization/assistant_document_kinds'

/** How the user answers the welcome (ACC-47). */
export const WELCOME_CHOICES = ['writing', 'voice', 'about', 'work'] as const
export type WelcomeChoice = (typeof WELCOME_CHOICES)[number]

export interface WelcomeDraft extends AssistantDocumentTexts {
  id: string
}

/** `assistant_profiles.welcome`: the conversation where they get to know each other. */
export interface Welcome {
  conversationId: string
  startedAt: string
  /** What the assistant proposed last. Nothing of it is in the documents before the user saves it. */
  draft: WelcomeDraft | null
  isSaved: boolean
}

/** One left in the middle must not hold the assistant's own documents closed for good. */
const WELCOME_HOURS = 24

/** Whether they are getting to know each other in this conversation now. */
export function isWelcomeRunning(welcome: Welcome | null, conversationId: string): boolean {
  return (
    welcome !== null &&
    welcome.conversationId === conversationId &&
    !welcome.isSaved &&
    DateTime.fromISO(welcome.startedAt).plus({ hours: WELCOME_HOURS }) > DateTime.now()
  )
}
