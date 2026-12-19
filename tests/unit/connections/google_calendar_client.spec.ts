import { test } from '@japa/runner'
import GoogleCalendarClient from '#integrations/connectors/google_calendar/google_calendar_client'

/**
 * K064-R3 pattern: the real SDK client against a stubbed camelCase
 * googleapis surface (injected factory, no network): shaping of
 * calendars/events and insert/patch/delete request bodies.
 */

interface CapturedCall {
  method: string
  params: Record<string, unknown>
}

function makeClient(overrides: { calendars?: unknown; events?: unknown; event?: unknown }): {
  client: GoogleCalendarClient
  calls: CapturedCall[]
} {
  const calls: CapturedCall[] = []
  const record = (method: string, data: unknown) => async (params: Record<string, unknown>) => {
    calls.push({ method, params })
    return { data }
  }
  const fake = {
    calendarList: {
      list: record('calendarList.list', overrides.calendars ?? { items: [] }),
    },
    events: {
      list: record('events.list', overrides.events ?? { items: [] }),
      get: record('events.get', overrides.event),
      insert: record('events.insert', overrides.event),
      patch: record('events.patch', overrides.event),
      delete: record('events.delete', {}),
    },
  }
  const client = new GoogleCalendarClient(() => fake as never)
  return { client, calls }
}

const AUTH = { accessToken: 'token-1' }

test.group('GoogleCalendarClient (K064)', () => {
  test('listCalendars shaping + primary flag', async ({ assert }) => {
    const { client, calls } = makeClient({
      calendars: {
        items: [
          { id: 'primary', summary: 'Me', primary: true },
          { id: 'work', summary: 'Work', primary: false },
        ],
      },
    })
    const calendars = await client.listCalendars(AUTH)
    assert.deepEqual(calendars, [
      { id: 'primary', summary: 'Me', primary: true },
      { id: 'work', summary: 'Work', primary: false },
    ])
    assert.equal(calls[0].method, 'calendarList.list')
  })

  test('listEvents shaping: all-day from date, attendees emails filtered', async ({ assert }) => {
    const { client, calls } = makeClient({
      events: {
        items: [
          {
            id: 'e1',
            summary: 'All day off',
            start: { date: '2026-12-25' },
            end: { date: '2026-12-26' },
            attendees: [{ email: 'a@x.com' }, {}, { email: 'b@x.com' }],
          },
          {
            id: 'e2',
            summary: 'Timed',
            start: { dateTime: '2026-12-25T10:00:00Z' },
            end: { dateTime: '2026-12-25T11:00:00Z' },
          },
        ],
      },
    })
    const events = await client.listEvents({
      auth: AUTH,
      calendarId: 'primary',
      timeMin: '2026-12-20T00:00:00Z',
      maxResults: 5,
    })
    assert.equal(events[0].allDay, true)
    assert.equal(events[0].start, '2026-12-25')
    assert.deepEqual(events[0].attendees, ['a@x.com', '(attendee)', 'b@x.com'])
    assert.equal(events[1].allDay, false)
    assert.equal(events[1].start, '2026-12-25T10:00:00Z')
    const listCall = calls.find((c) => c.method === 'events.list')
    assert.equal(listCall?.params.calendarId, 'primary')
    assert.equal(listCall?.params.singleEvents, true)
    assert.equal(listCall?.params.orderBy, 'startTime')
  })

  test('insert timed: requestBody uses dateTime + attendee emails', async ({ assert }) => {
    const { client, calls } = makeClient({
      event: {
        id: 'new-1',
        summary: 'Sync',
        start: { dateTime: '2026-12-21T09:00:00Z' },
        end: { dateTime: '2026-12-21T10:00:00Z' },
        attendees: [{ email: 'bob@example.com' }],
      },
    })
    const inserted = await client.insertEvent({
      auth: AUTH,
      calendarId: 'primary',
      event: {
        summary: 'Sync',
        start: '2026-12-21T09:00:00Z',
        end: '2026-12-21T10:00:00Z',
        attendees: ['bob@example.com'],
      },
    })
    assert.equal(inserted.id, 'new-1')
    assert.deepEqual(inserted.attendees, ['bob@example.com'])
    const insertCall = calls.find((c) => c.method === 'events.insert')
    assert.deepEqual(insertCall?.params.requestBody, {
      summary: 'Sync',
      start: { dateTime: '2026-12-21T09:00:00Z' },
      end: { dateTime: '2026-12-21T10:00:00Z' },
      attendees: [{ email: 'bob@example.com' }],
    })
  })

  test('insert all-day: requestBody uses date fields', async ({ assert }) => {
    const { client, calls } = makeClient({
      event: {
        id: 'new-2',
        summary: 'Off',
        start: { date: '2026-12-25' },
        end: { date: '2026-12-26' },
      },
    })
    await client.insertEvent({
      auth: AUTH,
      calendarId: 'primary',
      event: { summary: 'Off', start: '2026-12-25', end: '2026-12-26', allDay: true },
    })
    const insertCall = calls.find((c) => c.method === 'events.insert')
    assert.deepEqual(insertCall?.params.requestBody, {
      summary: 'Off',
      start: { date: '2026-12-25' },
      end: { date: '2026-12-26' },
    })
  })

  test('patch: only provided fields are sent', async ({ assert }) => {
    const { client, calls } = makeClient({
      event: { id: 'e1', summary: 'Moved', start: { dateTime: '2026-12-22T09:00:00Z' } },
    })
    await client.patchEvent({
      auth: AUTH,
      calendarId: 'primary',
      eventId: 'e1',
      patch: { summary: 'Moved', start: '2026-12-22T09:00:00Z' },
    })
    const patchCall = calls.find((c) => c.method === 'events.patch')
    assert.equal(patchCall?.params.eventId, 'e1')
    assert.deepEqual(patchCall?.params.requestBody, {
      summary: 'Moved',
      start: { dateTime: '2026-12-22T09:00:00Z' },
    })
  })

  test('delete: params carry calendarId + eventId only', async ({ assert }) => {
    const { client, calls } = makeClient({})
    await client.deleteEvent({ auth: AUTH, calendarId: 'work', eventId: 'e9' })
    const deleteCall = calls.find((c) => c.method === 'events.delete')
    assert.equal(deleteCall?.params.calendarId, 'work')
    assert.equal(deleteCall?.params.eventId, 'e9')
    assert.isUndefined(deleteCall?.params.sendUpdates)
  })

  test('R10: calendarList paginates via nextPageToken', async ({ assert }) => {
    const calls: CapturedCall[] = []
    let page = 0
    const fake = {
      calendarList: {
        list: async (params: Record<string, unknown>) => {
          calls.push({ method: 'calendarList.list', params })
          page++
          return {
            data:
              page === 1
                ? {
                    items: [{ id: 'c1', summary: 'One', primary: true }],
                    nextPageToken: 'tok-2',
                  }
                : { items: [{ id: 'c2', summary: 'Two', primary: false }] },
          }
        },
      },
      events: {},
    }
    const client = new GoogleCalendarClient(() => fake as never)
    const calendars = await client.listCalendars({ accessToken: 't' })
    assert.deepEqual(
      calendars.map((c) => c.id),
      ['c1', 'c2']
    )
    assert.lengthOf(calls, 2)
    assert.equal(calls[1].params.pageToken, 'tok-2')
  })

  test('R11: attendee presence counts even without email', async ({ assert }) => {
    const { client } = makeClient({
      events: {
        items: [
          {
            id: 'e1',
            summary: 'X',
            start: { dateTime: '2026-12-25T10:00:00Z' },
            end: { dateTime: '2026-12-25T11:00:00Z' },
            attendees: [{}, { email: '' }, { email: 'a@x.com' }],
          },
        ],
      },
    })
    const events = await client.listEvents({
      auth: AUTH,
      calendarId: 'primary',
      timeMin: '2026-12-20T00:00:00Z',
      maxResults: 5,
    })
    assert.lengthOf(events[0].attendees, 3)
    assert.deepEqual(events[0].attendees, ['(attendee)', '(attendee)', 'a@x.com'])
  })

  test('R1: floating/space/mismatched time shapes throw before any API call', async ({
    assert,
  }) => {
    const { client, calls } = makeClient({})
    await assert.rejects(() =>
      client.insertEvent({
        auth: AUTH,
        calendarId: 'primary',
        event: {
          summary: 'X',
          start: '2026-12-21T09:00:00',
          end: '2026-12-21T10:00:00Z',
        },
      })
    )
    await assert.rejects(() =>
      client.insertEvent({
        auth: AUTH,
        calendarId: 'primary',
        event: {
          summary: 'X',
          start: '2026-12-21 09:00:00Z',
          end: '2026-12-21T10:00:00Z',
        },
      })
    )
    await assert.rejects(() =>
      client.insertEvent({
        auth: AUTH,
        calendarId: 'primary',
        event: { summary: 'X', start: '2026-12-21T09:00:00Z', end: '2026-12-22', allDay: true },
      })
    )
    await assert.rejects(() =>
      client.patchEvent({
        auth: AUTH,
        calendarId: 'primary',
        eventId: 'e1',
        patch: { start: '2026-12-21' },
      })
    )
    assert.lengthOf(calls, 0, 'no API call on invalid shapes')
  })

  test('R7: sendUpdates forwarded only when the caller sets it', async ({ assert }) => {
    const { client, calls } = makeClient({
      event: { id: 'e1', summary: 'X' },
    })
    await client.insertEvent({
      auth: AUTH,
      calendarId: 'primary',
      event: {
        summary: 'X',
        start: '2026-12-21T09:00:00Z',
        end: '2026-12-21T10:00:00Z',
        attendees: ['bob@example.com'],
      },
      sendUpdates: 'externalOnly',
    })
    const insertCall = calls.find((c) => c.method === 'events.insert')
    assert.equal(insertCall?.params.sendUpdates, 'externalOnly')

    await client.deleteEvent({ auth: AUTH, calendarId: 'primary', eventId: 'e1' })
    const deleteCall = calls.find((c) => c.method === 'events.delete')
    assert.isUndefined(deleteCall?.params.sendUpdates)
  })

  test('getEvent shaping passes calendarId through', async ({ assert }) => {
    const { client } = makeClient({
      event: {
        id: 'e1',
        summary: 'One',
        description: 'Notes',
        start: { dateTime: '2026-12-25T10:00:00Z' },
        end: { dateTime: '2026-12-25T11:00:00Z' },
        attendees: [],
      },
    })
    const event = await client.getEvent({ auth: AUTH, calendarId: 'work', eventId: 'e1' })
    assert.equal(event.calendarId, 'work')
    assert.equal(event.description, 'Notes')
    assert.equal(event.allDay, false)
  })
})
