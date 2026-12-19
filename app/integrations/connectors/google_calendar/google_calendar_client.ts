import { google } from 'googleapis'
import type { calendar_v3 } from 'googleapis'
import {
  CalendarClient,
  type CalendarEventInfo,
  type CalendarEventInput,
  type CalendarEventPatch,
  type CalendarInfo,
} from '#contracts/calendar_client'

const OFFSET_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * K064-R1: the client only ever sends shapes Google accepts —
 * timed fields must be offset-bearing date-times (never floating
 * or space-separated), all-day fields date-only. Mismatches throw
 * before any API call.
 */
function assertTimeShape(value: string, allDay: boolean, field: string): void {
  const valid = allDay ? DATE_ONLY_RE.test(value) : OFFSET_DATETIME_RE.test(value)
  if (!valid) {
    throw new Error(
      `Invalid ${field} for ${allDay ? 'all-day' : 'timed'} event: offset-bearing ISO date-time or date-only required.`
    )
  }
}

function eventInfo(calendarId: string, event: calendar_v3.Schema$Event): CalendarEventInfo {
  const allDay = Boolean(event.start?.date)
  return {
    id: event.id ?? '',
    calendarId,
    summary: event.summary ?? null,
    description: event.description ?? null,
    start: event.start?.dateTime ?? event.start?.date ?? null,
    end: event.end?.dateTime ?? event.end?.date ?? null,
    allDay,
    // K064-R11: attendee PRESENCE counts (INT-31), email or not —
    // an attendee object without an email still involves a person.
    attendees: (event.attendees ?? []).map((attendee) =>
      attendee.email?.trim() ? attendee.email : '(attendee)'
    ),
  }
}

function eventBody(input: CalendarEventInput | CalendarEventPatch): calendar_v3.Schema$Event {
  const body: calendar_v3.Schema$Event = {}
  if (input.summary !== undefined) {
    body.summary = input.summary
  }
  if (input.description !== undefined) {
    body.description = input.description
  }
  const startValue = input.start
  const endValue = input.end
  const allDay = 'allDay' in input ? input.allDay : undefined
  if (startValue !== undefined) {
    assertTimeShape(startValue, allDay ?? false, 'start')
    body.start = allDay ? { date: startValue } : { dateTime: startValue }
  }
  if (endValue !== undefined) {
    assertTimeShape(endValue, allDay ?? false, 'end')
    body.end = allDay ? { date: endValue } : { dateTime: endValue }
  }
  if (input.attendees !== undefined) {
    body.attendees = input.attendees.map((email) => ({ email }))
  }
  return body
}

function defaultClientFactory(auth: { accessToken: string }): calendar_v3.Calendar {
  const oauth2 = new google.auth.OAuth2()
  oauth2.setCredentials({ access_token: auth.accessToken })
  return google.calendar({ version: 'v3', auth: oauth2 })
}

/**
 * The googleapis-backed Calendar client (K064, CN-01): per-connection
 * auth is the K062-resolved access token handed in by the caller.
 * Results are trimmed to the contract shapes (CN-07). The SDK
 * factory is injectable so unit tests stub the transport surface
 * with no network (K063-R3 precedent).
 */
export default class GoogleCalendarClient extends CalendarClient {
  constructor(
    private makeClient: (auth: {
      accessToken: string
    }) => calendar_v3.Calendar = defaultClientFactory
  ) {
    super()
  }

  async listCalendars(auth: { accessToken: string }): Promise<CalendarInfo[]> {
    const calendar = this.makeClient(auth)
    // K064-R10: paginate (250/page) with a sane page cap so accounts
    // with many calendars still resolve by name.
    const calendars: CalendarInfo[] = []
    let pageToken: string | undefined
    for (let page = 0; page < 10; page++) {
      const listed = await calendar.calendarList.list({ pageToken })
      for (const entry of listed.data.items ?? []) {
        calendars.push({
          id: entry.id ?? '',
          summary: entry.summary ?? null,
          primary: entry.primary ?? false,
        })
      }
      pageToken = listed.data.nextPageToken ?? undefined
      if (!pageToken) {
        break
      }
    }
    return calendars
  }

  async listEvents(input: {
    auth: { accessToken: string }
    calendarId: string
    timeMin: string
    maxResults: number
  }): Promise<CalendarEventInfo[]> {
    const calendar = this.makeClient(input.auth)
    const listed = await calendar.events.list({
      calendarId: input.calendarId,
      timeMin: input.timeMin,
      maxResults: input.maxResults,
      singleEvents: true,
      orderBy: 'startTime',
    })
    return (listed.data.items ?? []).map((event) => eventInfo(input.calendarId, event))
  }

  async getEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    eventId: string
  }): Promise<CalendarEventInfo> {
    const calendar = this.makeClient(input.auth)
    const fetched = await calendar.events.get({
      calendarId: input.calendarId,
      eventId: input.eventId,
    })
    return eventInfo(input.calendarId, fetched.data)
  }

  async insertEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    event: CalendarEventInput
    sendUpdates?: string
  }): Promise<CalendarEventInfo> {
    const calendar = this.makeClient(input.auth)
    const inserted = await calendar.events.insert({
      calendarId: input.calendarId,
      requestBody: eventBody(input.event),
      sendUpdates: input.sendUpdates,
    })
    return eventInfo(input.calendarId, inserted.data)
  }

  async patchEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    eventId: string
    patch: CalendarEventPatch
    sendUpdates?: string
  }): Promise<CalendarEventInfo> {
    const calendar = this.makeClient(input.auth)
    const patched = await calendar.events.patch({
      calendarId: input.calendarId,
      eventId: input.eventId,
      requestBody: eventBody(input.patch),
      sendUpdates: input.sendUpdates,
    })
    return eventInfo(input.calendarId, patched.data)
  }

  async deleteEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    eventId: string
    sendUpdates?: string
  }): Promise<void> {
    const calendar = this.makeClient(input.auth)
    await calendar.events.delete({
      calendarId: input.calendarId,
      eventId: input.eventId,
      sendUpdates: input.sendUpdates,
    })
  }
}
