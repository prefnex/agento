import { randomUUID } from 'node:crypto'
import { API_PREFIX } from '#config/api'
import { assertContract, assertSchema, type Method } from '#tests/helpers/api'
import { until } from './stack.js'

interface LiveEvent {
  type: string
  conversationId?: string
  taskId?: string
  text?: string
  /** `performance.now()` on arrival. */
  at: number
}

export interface Answer {
  status: number
  data: any
  code?: string
  message?: string
  text: string
  headers: Headers
}

/** What the desktop app has, and nothing more: the address, the contract and `fetch`. */
export class AppClient {
  token = ''
  userId = ''
  language = 'en'
  events: LiveEvent[] = []
  isLive = false
  private connection: AbortController | null = null

  constructor(private url: string) {}

  async request(method: Method, path: string, body?: object | FormData): Promise<Answer> {
    const isForm = body instanceof FormData
    const response = await fetch(`${this.url}${API_PREFIX}${path}`, {
      method: method.toUpperCase(),
      redirect: 'manual',
      headers: {
        'accept': 'application/json',
        'accept-language': this.language,
        'x-agento-client': 'app/1.0.0; os=linux',
        ...(this.token && { authorization: `Bearer ${this.token}` }),
        ...(body && !isForm && { 'content-type': 'application/json' }),
      },
      body: isForm ? body : body && JSON.stringify(body),
    })
    const text = await response.text()
    const isJson = response.headers.get('content-type')?.includes('application/json')
    const json = text && isJson ? JSON.parse(text) : undefined
    assertContract(method, `${API_PREFIX}${path}`, {
      status: () => response.status,
      text: () => text,
      body: () => json,
    })
    const [error] = json?.errors ?? []
    return {
      status: response.status,
      data: json?.data,
      code: error?.code,
      message: error?.message,
      text,
      headers: response.headers,
    }
  }

  /** Like `request`, for a step that must work. */
  async ok(method: Method, path: string, body?: object | FormData): Promise<any> {
    const answer = await this.request(method, path, body)
    if (answer.status >= 300) {
      throw new Error(`${method} ${path} answered ${answer.status} ${answer.text}`)
    }
    return answer.data
  }

  /** Keeps the token and asks who it belongs to, as the app does after signing in. */
  async useToken({ token }: { token: string }): Promise<this> {
    this.token = token
    const { user } = await this.ok('get', '/me')
    this.userId = user.id
    return this
  }

  async connect(): Promise<void> {
    const uid = randomUUID()
    const connection = new AbortController()
    this.connection = connection
    const response = await fetch(`${this.url}${API_PREFIX}/live?uid=${uid}`, {
      headers: { authorization: `Bearer ${this.token}`, accept: 'text/event-stream' },
      signal: connection.signal,
    })
    if (response.status !== 200) throw new Error(`the stream answered ${response.status}`)
    void this.read(response)
    await until('the first bytes', () => this.isLive)
    await this.ok('post', '/live/subscribe', { uid, channel: `users/${this.userId}/live` })
  }

  private async read(response: Response): Promise<void> {
    const decoder = new TextDecoder()
    let pending = ''
    try {
      for await (const chunk of response.body!) {
        this.isLive = true
        pending += decoder.decode(chunk, { stream: true })
        const frames = pending.split('\n\n')
        pending = frames.pop()!
        for (const frame of frames) {
          const data = /^data: (.*)$/m.exec(frame)
          if (!data) continue
          const message = JSON.parse(data[1])
          assertSchema('LiveMessage', message)
          this.events.push({ ...message.payload, at: performance.now() })
        }
      }
    } catch (error) {
      // The connection was cut: by `disconnect`, or by a server that went away.
      if (error instanceof Error && error.message.startsWith('not a LiveMessage')) throw error
    } finally {
      this.isLive = false
    }
  }

  async disconnect(): Promise<void> {
    this.connection?.abort()
    await until('the stream to end', () => !this.isLive)
  }

  async mainConversation(): Promise<string> {
    const conversations: any[] = await this.ok('get', '/conversations')
    return conversations[0].id
  }

  async messages(conversationId: string): Promise<any[]> {
    const page = await this.ok('get', `/conversations/${conversationId}/messages`)
    return page.messages
  }

  send(conversationId: string, text: string, clientMessageId: string = randomUUID()) {
    return this.ok('post', `/conversations/${conversationId}/messages`, { text, clientMessageId })
  }

  drafts(conversationId: string): string[] {
    return this.events
      .filter((event) => {
        return event.type === 'conversation.draft' && event.conversationId === conversationId
      })
      .map((event) => event.text!)
  }

  /** Waits for a stored assistant message with these words. */
  reply(conversationId: string, words: string, timeoutMs = 20_000): Promise<any> {
    return until(
      `the reply "${words}"`,
      async () => {
        const messages = await this.messages(conversationId)
        return messages.find(
          ({ role, content }) => role === 'assistant' && content?.includes(words)
        )
      },
      timeoutMs
    )
  }
}
