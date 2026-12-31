import { randomUUID } from 'node:crypto'
import { get } from 'node:http'
import type { ApiClient } from '@japa/api-client'
import env from '#start/env'
import { api, assertSchema } from '#tests/helpers/api'

export interface LiveClient {
  uid: string
  headers: Record<string, unknown>
  /** Payloads in the order they arrived, each checked against the contract. */
  events: any[]
  pings: () => number
  isClosed: () => boolean
  disconnect: () => void
}

export async function waitUntil(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 5000
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for: ${condition}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/** Opens `/api/v1/live` over a real connection and waits for its first bytes. */
export async function openLive(token: string, uid: string = randomUUID()): Promise<LiveClient> {
  const events: any[] = []
  let received = ''
  let pings = 0
  let closed = false

  const { promise, resolve, reject } = Promise.withResolvers<Record<string, unknown>>()
  const request = get(
    {
      host: env.get('HOST'),
      port: env.get('PORT'),
      path: `/api/v1/live?uid=${uid}`,
      headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
      agent: false,
    },
    (response) => {
      if (response.statusCode !== 200) {
        response.resume()
        reject(new Error(`the stream answered ${response.statusCode}`))
        return
      }
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => {
        received += chunk
        const frames = received.split('\n\n')
        received = frames.pop()!
        for (const frame of frames.map((text) => text.trim())) {
          if (frame === ':ok') resolve(response.headers)
          else if (frame === ': ping') pings++
          else if (frame.startsWith('data: ')) {
            const message = JSON.parse(frame.slice('data: '.length))
            assertSchema('LiveMessage', message)
            events.push(message.payload)
          } else if (frame) {
            throw new Error(`unexpected frame: ${frame}`)
          }
        }
      })
      response.on('error', () => {})
      response.on('close', () => {
        closed = true
      })
    }
  )
  request.on('error', reject)

  return {
    uid,
    headers: await promise,
    events,
    pings: () => pings,
    isClosed: () => closed,
    disconnect: () => request.destroy(),
  }
}

/** Opens a stream and subscribes it to the user's channel, as the app does. */
export async function listenLive(client: ApiClient, token: string, userId: string) {
  const live = await openLive(token)
  const response = await api(client, 'post', '/api/v1/live/subscribe', {
    token,
    json: { uid: live.uid, channel: `users/${userId}/live` },
  })
  response.assertStatus(204)
  return live
}
