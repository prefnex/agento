import type { MessageWork, WorkStep } from '#contracts/message_work'
import { scrubCredentialText } from '#services/secrets/secret_patterns'

/** Kept of one stretch of thinking, and sent of it while it runs (RT-10). */
const MOST_THINKING = 12_000
const MOST_LIVE_THINKING = 2000
const THINKING_EVERY_MS = 250

/** Tools that only decorate the chat or load others: not a step to the user. */
const SILENT_TOOLS: ReadonlySet<string> = new Set([
  'show_expression',
  'react_to_message',
  'load_tools',
])

type OpenStep = { -readonly [K in keyof WorkStep]: WorkStep[K] } & { startedMs: number }

/** Collects the steps of one turn, and shows them live (T301 AG-20). */
export default class TurnWork {
  #steps: OpenStep[] = []
  #startedMs: number
  #shownMs = 0

  constructor(
    private now: () => number,
    private show: (work: MessageWork) => void
  ) {
    this.#startedMs = now()
  }

  think(text: string): void {
    const nowMs = this.now()
    let step = this.#running()
    if (step?.kind !== 'thinking') {
      step = this.#open('thinking', null)
    }
    step.detail = `${step.detail ?? ''}${text}`.slice(0, MOST_THINKING)
    if (nowMs - this.#shownMs >= THINKING_EVERY_MS) {
      this.#announce()
    }
  }

  startTool(name: string): void {
    this.endStep()
    if (!SILENT_TOOLS.has(name)) {
      this.#open('tool', name)
      this.#announce()
    }
  }

  /** Ends whatever runs: the thinking when the words begin, or a tool. */
  endStep(status: 'done' | 'failed' = 'done'): void {
    const step = this.#running()
    if (step) {
      step.status = status
      step.seconds = this.#secondsSince(step.startedMs)
      this.#announce()
    }
  }

  /** What to keep with the message, or null when there is nothing to open. */
  finish(status: 'done' | 'failed'): MessageWork | null {
    const step = this.#running()
    if (step) {
      step.status = status
      step.seconds = this.#secondsSince(step.startedMs)
    }
    return this.#steps.length > 0 ? this.#view(status, MOST_THINKING) : null
  }

  #open(kind: 'thinking' | 'tool', name: string | null): OpenStep {
    this.endStep()
    const step: OpenStep = {
      kind,
      name,
      detail: null,
      status: 'running',
      seconds: null,
      startedMs: this.now(),
    }
    this.#steps.push(step)
    return step
  }

  #running(): OpenStep | undefined {
    const last = this.#steps.at(-1)
    return last?.status === 'running' ? last : undefined
  }

  #secondsSince(startedMs: number): number {
    return Math.max(0, Math.round((this.now() - startedMs) / 1000))
  }

  #announce(): void {
    this.#shownMs = this.now()
    this.show(this.#view('running', MOST_LIVE_THINKING))
  }

  #view(status: MessageWork['status'], mostThinking: number): MessageWork {
    return {
      source: 'turn',
      status,
      seconds: this.#secondsSince(this.#startedMs),
      steps: this.#steps.map(({ startedMs, detail, ...step }) => ({
        ...step,
        detail: detail?.trim() ? scrubCredentialText(detail.trim()).slice(-mostThinking) : null,
      })),
    }
  }
}
