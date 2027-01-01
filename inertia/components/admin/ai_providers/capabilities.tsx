import {
  AudioLines,
  Brain,
  Database,
  Eye,
  Image as ImageIcon,
  MessageSquare,
  Mic,
  Volume2,
  Wrench,
} from 'lucide-react'
import { Badge } from '~/components/ui/badge'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'

export type Provider = Data.Admin.AiProviders['providers'][number]
export type AiModel = Provider['models'][number]

export const CAPABILITIES = [
  'chat',
  'vision',
  'tools',
  'reasoning',
  'embedding',
  'transcribe',
  'speech',
  'image',
  'realtime',
] as const
export type Capability = (typeof CAPABILITIES)[number]

export const CAPABILITY_ICONS: Record<Capability, typeof MessageSquare> = {
  chat: MessageSquare,
  vision: Eye,
  tools: Wrench,
  reasoning: Brain,
  embedding: Database,
  transcribe: Mic,
  speech: Volume2,
  image: ImageIcon,
  realtime: AudioLines,
}

/** What a model that talks may also do. Every such model shows all three, had or not. */
export const FEATURES = ['vision', 'tools', 'reasoning'] as const
export type Feature = (typeof FEATURES)[number]

function isFeature(capability: string): capability is Feature {
  return (FEATURES as readonly string[]).includes(capability)
}

/** The features of a model that talks, in fixed places so a list reads as columns. */
function FeatureMarks({ capabilities }: { capabilities: string[] }) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-wrap items-center gap-1.5">
      {FEATURES.map((feature) => {
        const has = capabilities.includes(feature)
        const Icon = CAPABILITY_ICONS[feature]
        const name = t(`admin.aiProviders.modelEditor.capability.${feature}`)
        return (
          <li
            key={feature}
            title={has ? undefined : t('admin.aiProviders.models.without', { name })}
            className={cn(
              'inline-flex h-6 items-center gap-1.5 rounded-sm px-2 text-xs font-medium',
              has ? 'bg-brand-soft text-brand' : 'text-muted-foreground opacity-50'
            )}
          >
            <Icon className="size-3.5" aria-hidden="true" />
            <span aria-hidden={!has}>{name}</span>
            {has ? null : (
              <span className="sr-only">{t('admin.aiProviders.models.without', { name })}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Everything a model can do: what it is for, then its features if it talks. */
export function ModelAbilities({ model }: { model: AiModel }) {
  const { t } = useTranslation()
  if (model.capabilities.length === 0) {
    return <Badge variant="neutral">{t('admin.aiProviders.models.unsupported')}</Badge>
  }
  const talks = model.capabilities.some((cap) => cap === 'chat' || cap === 'realtime')
  const uses = CAPABILITIES.filter(
    (cap) => cap !== 'chat' && model.capabilities.includes(cap) && !(talks && isFeature(cap))
  )
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {uses.map((cap) => {
        const Icon = CAPABILITY_ICONS[cap]
        return (
          <Badge key={cap} variant="neutral">
            <Icon aria-hidden="true" />
            <span>{t(`admin.aiProviders.modelEditor.capability.${cap}`)}</span>
          </Badge>
        )
      })}
      {model.voices.length > 0 ? (
        <Badge variant="success" title={model.voices.join(', ')}>
          <Volume2 aria-hidden="true" />
          <span>{t('admin.aiProviders.models.voices', { count: model.voices.length })}</span>
        </Badge>
      ) : null}
      {talks ? <FeatureMarks capabilities={model.capabilities} /> : null}
    </div>
  )
}

export function CapabilityPicker({
  value,
  onToggle,
}: {
  value: Capability[]
  onToggle: (capability: Capability, checked: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap gap-2">
      {CAPABILITIES.map((capability) => {
        const checked = value.includes(capability)
        const Icon = CAPABILITY_ICONS[capability]
        return (
          <label
            key={capability}
            className={cn(
              'inline-flex cursor-pointer items-center gap-2 rounded-pill border px-3 py-1.5 text-xs transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring',
              checked
                ? 'border-brand bg-brand-soft text-foreground'
                : 'border-border text-muted-foreground'
            )}
          >
            <input
              type="checkbox"
              name="capabilities[]"
              value={capability}
              checked={checked}
              onChange={(event) => onToggle(capability, event.target.checked)}
              className="sr-only"
            />
            <Icon className="size-3.5" aria-hidden="true" />
            <span>{t(`admin.aiProviders.modelEditor.capability.${capability}`)}</span>
          </label>
        )
      })}
    </div>
  )
}
