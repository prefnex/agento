import vine from '@vinejs/vine'
import type { ApplicationService } from '@adonisjs/core/types'
import AssistantToolRegistry from '#agent/tools/registry'
import AiGateway, {
  type AiCallOutcome,
  type AiEmbedResult,
  type AiGatewayMessage,
  type AiGenerateTextResult,
  type AiStreamTextInput,
  type AiStreamTextResult,
  type AiToolCall,
} from '#contracts/ai_gateway'
import type { AssistantTool } from '#contracts/assistant_tool'
import GeoipLocator from '#contracts/geoip_locator'
import RegistrationGate, {
  type RegistrationGateDecision,
  type RegistrationGateInput,
} from '#contracts/extensions/registration_gate'

const OUTCOME: AiCallOutcome = {
  inputTokens: 1,
  outputTokens: 1,
  cachedTokens: 0,
  modelId: 'scripted-model',
  providerId: 'scripted-provider',
  providerCostUsd: 0,
  viaByok: false,
  fallbackUsed: false,
}

interface Reply {
  text: string
  /** Pause after each word, long enough to be seen as growing text. */
  wordMs: number
  toolCalls: AiToolCall[]
}

function textOf({ content }: AiGatewayMessage): string {
  if (typeof content === 'string') return content
  return content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')
}

function hasToolResult({ content }: AiGatewayMessage): boolean {
  return typeof content !== 'string' && content.some((part) => part.type === 'tool-result')
}

/** The user's words decide the answer, so a test reads as a conversation. */
function replyTo(messages: AiGatewayMessage[]): Reply {
  const words = (text: string, wordMs = 40): Reply => ({ text, wordMs, toolCalls: [] })
  const call = (name: string, args: Record<string, unknown>): Reply => ({
    text: '',
    wordMs: 0,
    toolCalls: [{ id: `call-${name}`, name, args }],
  })

  const lastUser = messages.findLastIndex(({ role }) => role === 'user')
  const asked = lastUser === -1 ? '' : textOf(messages[lastUser])
  if (messages.slice(lastUser + 1).some(hasToolResult)) return words('The tool has finished.')
  if (asked.includes('send the parcel')) return call('e2e_send_parcel', { to: 'Mona' })
  if (asked.includes('plan the long job')) {
    return call('create_task', {
      title: 'The long job',
      steps: [{ kind: 'model', title: 'Long step', input: { prompt: 'work on the long job' } }],
    })
  }
  if (asked.includes('work on the long job')) return words('long '.repeat(12).trim(), 1000)
  if (asked.includes('count slowly')) {
    return words(Array.from({ length: 20 }, (_, index) => `n${index + 1}`).join(' '), 300)
  }
  // Both the summary of a file and the answer about it are made from its text.
  const fromFile = /FILE-CODE-\w+/.exec(asked)
  if (fromFile) return words(`It says ${fromFile[0]}`)
  const marker = /say (\S+)/.exec(asked)
  return words(marker ? `You asked me to say ${marker[1]}` : 'Hello from the scripted model')
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

class ScriptedGateway extends AiGateway {
  async generateText({ messages }: AiStreamTextInput): Promise<AiGenerateTextResult> {
    const { text, wordMs, toolCalls } = replyTo(messages)
    await pause(wordMs * text.split(' ').length)
    return { ...OUTCOME, text, toolCalls }
  }

  async streamText({ messages }: AiStreamTextInput): Promise<AiStreamTextResult> {
    const { text, wordMs, toolCalls } = replyTo(messages)
    async function* textStream() {
      for (const word of text.match(/\S+\s*/g) ?? []) {
        yield word
        await pause(wordMs)
      }
    }
    return {
      textStream: textStream(),
      usage: Promise.resolve(OUTCOME),
      toolCalls: Promise.resolve(toolCalls),
    }
  }

  async embed({ texts }: { texts: string[] }): Promise<AiEmbedResult> {
    const embeddings = texts.map(() => Array.from({ length: 1536 }, () => 0.01))
    return { ...OUTCOME, embeddings, embeddingDims: 1536 }
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}

/** Sensitive, so it waits for an approval; it only says it was done. */
class SendParcelTool implements AssistantTool {
  name = 'e2e_send_parcel'
  category = 'connections' as const
  summary = 'Send a parcel'
  description = 'Send a parcel to a person.'
  sensitive = true
  execution = 'inline' as const
  parametersSchema = {
    type: 'object',
    properties: { to: { type: 'string' } },
    required: ['to'],
    additionalProperties: false,
  }
  parametersValidator = vine.create({ to: vine.string() })

  async execute(_ctx: unknown, args: Record<string, unknown>) {
    return { outcome: 'sent', to: args.to }
  }
}

/** Refuses some emails, as an instance with its own rules would (EXT-03). */
class PickyRegistrationGate extends RegistrationGate {
  async evaluate({ email }: RegistrationGateInput): Promise<RegistrationGateDecision> {
    if (email.startsWith('refused')) return { status: 'reject', reasonCode: 'e2e.refused' }
    if (email.startsWith('waiting')) return { status: 'wait', reasonCode: 'e2e.waiting' }
    return { status: 'admit' }
  }
}

/** The real one downloads its database when the worker starts. */
class NoGeoip extends GeoipLocator {
  async lookup(): Promise<null> {
    return null
  }

  async refresh(): Promise<boolean> {
    return false
  }

  async reload(): Promise<void> {}

  setPathForTesting() {
    return () => {}
  }

  setReaderForTesting() {
    return () => {}
  }
}

/** Replaces the model with a script. Loaded only by the e2e suite, through `EXTENSIONS`. */
export default class E2eExtensionProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(AiGateway, () => new ScriptedGateway())
    this.app.container.singleton(GeoipLocator, () => new NoGeoip())
    this.app.container.singleton(RegistrationGate, () => new PickyRegistrationGate())
    this.app.container.resolving(AssistantToolRegistry, (registry) => {
      if (!registry.get('e2e_send_parcel')) registry.register(new SendParcelTool())
    })
  }
}
