/**
 * Google Calendar API transport contract (K064, CN-01/T501): plain
 * data in/out; the official-SDK implementation lives under
 * `app/integrations/connectors/google_calendar/` and is bound by the
 * connections provider (ARC-21). Auth is per-connection (the caller
 * passes the K062-resolved access token; refresh/401 handling stays
 * in `ConnectionService`). Event text fields are trimmed at the
 * tool layer (CN-07); this surface returns the raw trimmed records.
 */
export interface CalendarInfo {
  id: string
  summary: string | null
  primary: boolean
}

export interface CalendarEventInfo {
  id: string
  calendarId: string
  summary: string | null
  description: string | null
  /** ISO date-time, or ISO date when `allDay`. */
  start: string | null
  end: string | null
  allDay: boolean
  /** Attendee email addresses (INT-31 sensitivity input). */
  attendees: string[]
}

export interface CalendarEventInput {
  summary: string
  description?: string | null
  /** ISO date-time, or ISO date when `allDay`. */
  start: string
  end: string
  allDay?: boolean
  attendees?: string[]
}

export interface CalendarEventPatch {
  summary?: string
  description?: string | null
  start?: string
  end?: string
  allDay?: boolean
  attendees?: string[]
}

export type CalendarClientAuth = { accessToken: string }

export abstract class CalendarClient {
  abstract listCalendars(auth: { accessToken: string }): Promise<CalendarInfo[]>

  abstract listEvents(input: {
    auth: { accessToken: string }
    calendarId: string
    timeMin: string
    maxResults: number
  }): Promise<CalendarEventInfo[]>

  abstract getEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    eventId: string
  }): Promise<CalendarEventInfo>

  abstract insertEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    event: CalendarEventInput
    /** K064-R7: 'externalOnly' when attendees are involved; omitted for personal events. */
    sendUpdates?: string
  }): Promise<CalendarEventInfo>

  abstract patchEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    eventId: string
    patch: CalendarEventPatch
    /** K064-R7: 'externalOnly' when the resulting event has attendees. */
    sendUpdates?: string
  }): Promise<CalendarEventInfo>

  abstract deleteEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    eventId: string
    /** K064-R7: 'externalOnly' when the deleted event had attendees. */
    sendUpdates?: string
  }): Promise<void>
}
