import type { IncomingMessage, Server as HttpServer } from 'node:http'
import type { Duplex } from 'node:stream'
import logger from '@adonisjs/core/services/logger'
import { WebSocket, WebSocketServer } from 'ws'
import type {
  VoiceEndReason,
  VoiceLink,
  VoiceLinkEvent,
  VoiceLinkHandler,
} from '#contracts/voice_link'

/** The same address for the site and the app (T308 LVC-03). */
export const VOICE_SOCKET_PATH = '/voice/live'

const MAX_MESSAGE_BYTES = 64 * 1024
/** Several times what a microphone makes at 24 kHz, for a network that catches up. */
const MAX_BYTES_PER_SECOND = 300 * 1024
const BURST_BYTES = 2 * 1024 * 1024
/** The client is not reading: its sound is dropped by ending the conversation. */
const MAX_WAITING_BYTES = 16 * 1024 * 1024

export interface VoiceSocketOptions {
  /** Whether a page of this origin may connect (T109 API-40). */
  allowsOrigin: (origin: string) => boolean
  connect: (ticket: string, link: VoiceLink) => Promise<VoiceLinkHandler | null>
  ticketTimeoutMs?: number
  pingMs?: number
}

/**
 * Carries voice conversations over WebSocket (T308 LVC-02, LVC-04). The first
 * message is `{ "type": "start", "ticket" }`; after it binary messages are
 * sound both ways and text messages are events in JSON. It never logs either.
 */
export default class VoiceSocketServer {
  private server = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
    perMessageDeflate: false,
  })

  constructor(private options: VoiceSocketOptions) {}

  attach(http: HttpServer): void {
    http.on('upgrade', (request, socket: Duplex, head) => {
      if (request.url?.split('?')[0] !== VOICE_SOCKET_PATH) {
        // Without this the connection of nobody would stay open.
        if (http.listenerCount('upgrade') === 1) socket.destroy()
        return
      }
      const { origin } = request.headers
      if (!origin || !this.options.allowsOrigin(origin)) {
        // Node leaves this socket without a listener: a reset here would stop the process.
        socket.on('error', () => socket.destroy())
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        return
      }
      this.server.handleUpgrade(request as IncomingMessage, socket, head, (client) =>
        this.accept(client)
      )
    })
  }

  /** Closes what is left, for a restart. */
  close(): void {
    for (const client of this.server.clients) client.terminate()
    this.server.close()
  }

  private accept(client: WebSocket): void {
    const { connect, ticketTimeoutMs = 5_000, pingMs = 15_000 } = this.options
    let handler: VoiceLinkHandler | null = null
    let started = false
    let alive = true
    let allowance = BURST_BYTES
    let countedAt = Date.now()

    const link: VoiceLink = {
      sendAudio: (audio) => {
        if (client.readyState !== WebSocket.OPEN) return
        if (client.bufferedAmount > MAX_WAITING_BYTES) {
          client.terminate()
          return
        }
        client.send(audio, { binary: true })
      },
      sendEvent: (event: VoiceLinkEvent) => {
        if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(event))
      },
      end: (reason: VoiceEndReason) => {
        if (client.readyState !== WebSocket.OPEN) return
        client.send(JSON.stringify({ type: 'ended', reason }))
        client.close(1000)
      },
    }

    const ticketTimer = setTimeout(() => link.end('refused'), ticketTimeoutMs)
    const pingTimer = setInterval(() => {
      if (!alive) {
        client.terminate()
        return
      }
      alive = false
      client.ping()
    }, pingMs)

    client.on('pong', () => {
      alive = true
    })
    client.on('error', () => client.terminate())
    client.on('close', () => {
      clearTimeout(ticketTimer)
      clearInterval(pingTimer)
      handler?.end('user')
    })
    client.on('message', (data: Buffer, isBinary) => {
      const now = Date.now()
      allowance = Math.min(
        BURST_BYTES,
        allowance + ((now - countedAt) / 1000) * MAX_BYTES_PER_SECOND
      )
      countedAt = now
      allowance -= data.length
      if (allowance < 0) {
        client.close(1008)
        return
      }

      if (isBinary) {
        handler?.hear(data)
        return
      }
      const message = parse(data)
      if (message.type === 'end') {
        handler?.end('user')
      } else if (message.type === 'start' && !started && typeof message.ticket === 'string') {
        started = true
        clearTimeout(ticketTimer)
        connect(message.ticket, link).then(
          (accepted) => {
            handler = accepted
            // It left while the ticket was being read.
            if (client.readyState !== WebSocket.OPEN) accepted?.end('user')
          },
          (error: unknown) => {
            logger.use('app').error({ err: error }, 'A voice conversation could not be started')
            link.end('failed')
          }
        )
      }
    })
  }
}

function parse(data: Buffer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(data.toString('utf8'))
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
