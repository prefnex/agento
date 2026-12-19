import { google } from 'googleapis'
import type { calendar_v3 } from 'googleapis'
import {
  CalendarClient,
  type CalendarEventInfo,
  type CalendarEventInput,
  type CalendarEventPatch,
  type CalendarInfo,
} from '#contracts/calendar_client'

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
    attendees: (event.attendees ?? [])
      .map((attendee) => attendee.email ?? '')
      .filter((email) => email.length > 0),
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
    body.start = allDay ? { date: startValue } : { dateTime: startValue }
  }
  if (endValue !== undefined) {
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
    const listed = await calendar.calendarList.list({})
    return (listed.data.items ?? []).map((entry) => ({
      id: entry.id ?? '',
      summary: entry.summary ?? null,
      primary: entry.primary ?? false,
    }))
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
  }): Promise<CalendarEventInfo> {
    const calendar = this.makeClient(input.auth)
    const inserted = await calendar.events.insert({
      calendarId: input.calendarId,
      requestBody: eventBody(input.event),
    })
    return eventInfo(input.calendarId, inserted.data)
  }

  async patchEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    eventId: string
    patch: CalendarEventPatch
  }): Promise<CalendarEventInfo> {
    const calendar = this.makeClient(input.auth)
    const patched = await calendar.events.patch({
      calendarId: input.calendarId,
      eventId: input.eventId,
      requestBody: eventBody(input.patch),
    })
    return eventInfo(input.calendarId, patched.data)
  }

  async deleteEvent(input: {
    auth: { accessToken: string }
    calendarId: string
    eventId: string
  }): Promise<void> {
    const calendar = this.makeClient(input.auth)
    await calendar.events.delete({ calendarId: input.calendarId, eventId: input.eventId })
  }
}
