import { useMemo, useState } from 'react'
import { Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import {
  CAPABILITY_ICONS,
  FEATURES,
  ModelAbilities,
  type AiModel,
  type Feature,
  type Provider,
} from '~/components/admin/ai_providers/capabilities'
import EmptyState from '~/components/common/empty_state'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Switch } from '~/components/ui/switch'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

const PAGE_SIZE = 40

const STATUSES = ['all', 'enabled', 'disabled', 'missing'] as const
type Status = (typeof STATUSES)[number]

/** Each tab and the capabilities that put a model in it. */
const KINDS = {
  chat: ['chat'],
  voice: ['realtime', 'transcribe', 'speech'],
  search: ['embedding'],
  image: ['image'],
} as const
type Kind = 'all' | keyof typeof KINDS | 'other'
const KIND_TABS: Kind[] = ['all', 'chat', 'voice', 'search', 'image', 'other']

function isOfKind(model: AiModel, kind: Kind): boolean {
  if (kind === 'all') return true
  if (kind === 'other') {
    return !Object.values(KINDS)
      .flat()
      .some((cap) => model.capabilities.includes(cap))
  }
  return KINDS[kind].some((cap) => model.capabilities.includes(cap))
}

/** One provider's models: by kind, by what they can do, and the ones turned on first. */
export default function ModelList({
  provider,
  fetching,
  isBusy,
  onFetch,
  onAdd,
  onToggle,
  onEdit,
  onDelete,
}: {
  provider: Provider
  fetching: boolean
  isBusy: (model: AiModel) => boolean
  onFetch: () => void
  onAdd: () => void
  onToggle: (model: AiModel, enabled: boolean) => void
  onEdit: (model: AiModel) => void
  onDelete: (model: AiModel) => void
}) {
  const { t } = useTranslation()
  const [kind, setKind] = useState<Kind>('all')
  const [features, setFeatures] = useState<Feature[]>([])
  const [status, setStatus] = useState<Status>('all')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)

  const tabs = KIND_TABS.map((id) => ({
    id,
    count: provider.models.filter((model) => isOfKind(model, id)).length,
  })).filter((tab) => tab.id === 'all' || tab.count > 0)
  // A refresh can empty the open tab.
  const openKind = tabs.some((tab) => tab.id === kind) ? kind : 'all'
  const canFilterFeatures = openKind === 'all' || openKind === 'chat'

  const models = useMemo(() => {
    const words = search.trim().toLowerCase()
    return provider.models
      .filter(
        (model) =>
          isOfKind(model, openKind) &&
          model.modelKey.toLowerCase().includes(words) &&
          (!canFilterFeatures || features.every((cap) => model.capabilities.includes(cap))) &&
          (status === 'all' ||
            (status === 'enabled' && model.enabled) ||
            (status === 'disabled' && !model.enabled) ||
            (status === 'missing' && model.missingSince !== null))
      )
      .sort((a, b) => Number(b.enabled) - Number(a.enabled))
  }, [provider.models, openKind, canFilterFeatures, features, status, search])

  const clear = () => {
    setKind('all')
    setFeatures([])
    setStatus('all')
    setSearch('')
  }

  if (provider.models.length === 0) {
    return (
      <EmptyState
        icon={<RefreshCw className="size-5" aria-hidden="true" />}
        title={t('admin.aiProviders.modelsFor')}
        description={t('admin.aiProviders.noModels')}
      >
        <Button type="button" disabled={fetching || !provider.hasKey} onClick={onFetch}>
          {t('admin.aiProviders.fetchModels')}
        </Button>
        <Button type="button" variant="secondary" onClick={onAdd}>
          <Plus className="size-4" aria-hidden="true" />
          <span>{t('admin.aiProviders.addModel')}</span>
        </Button>
      </EmptyState>
    )
  }

  return (
    <section aria-label={t('admin.aiProviders.modelsFor')} className="flex min-w-0 flex-col gap-4">
      <div
        role="group"
        aria-label={t('admin.aiProviders.models.kind')}
        className="flex gap-1 overflow-x-auto border-b border-border [scrollbar-width:none]"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={openKind === tab.id}
            onClick={() => {
              setKind(tab.id)
              setLimit(PAGE_SIZE)
            }}
            className={cn(
              'inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
              openKind === tab.id
                ? 'border-brand text-brand'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            <span>{t(`admin.aiProviders.models.kinds.${tab.id}`)}</span>
            <span className="text-xs tabular-nums">{tab.count}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setLimit(PAGE_SIZE)
            }}
            aria-label={t('admin.aiProviders.searchPlaceholder')}
            placeholder={t('admin.aiProviders.searchPlaceholder')}
            className="rounded-pill ps-9"
          />
        </div>
        <Select
          value={status}
          onValueChange={(next) => setStatus((next ?? 'all') as Status)}
          items={STATUSES.map((id) => ({ value: id, label: t(`admin.aiProviders.filters.${id}`) }))}
        >
          <SelectTrigger aria-label={t('admin.aiProviders.models.status')} className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUSES.map((id) => (
              <SelectItem key={id} value={id}>
                {t(`admin.aiProviders.filters.${id}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" variant="secondary" onClick={onAdd}>
          <Plus className="size-4" aria-hidden="true" />
          <span>{t('admin.aiProviders.addModel')}</span>
        </Button>
      </div>

      {canFilterFeatures ? (
        <div
          role="group"
          aria-label={t('admin.aiProviders.models.can')}
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-xs text-muted-foreground" aria-hidden="true">
            {t('admin.aiProviders.models.can')}
          </span>
          {FEATURES.map((feature) => {
            const on = features.includes(feature)
            const Icon = CAPABILITY_ICONS[feature]
            return (
              <Button
                key={feature}
                type="button"
                size="sm"
                variant="secondary"
                aria-pressed={on}
                className={on ? 'bg-brand-soft text-brand' : undefined}
                onClick={() => {
                  setFeatures(
                    on ? features.filter((entry) => entry !== feature) : [...features, feature]
                  )
                  setLimit(PAGE_SIZE)
                }}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span>{t(`admin.aiProviders.modelEditor.capability.${feature}`)}</span>
              </Button>
            )
          })}
        </div>
      ) : null}

      {models.length === 0 ? (
        <EmptyState
          icon={<Search className="size-5" aria-hidden="true" />}
          title={t('admin.aiProviders.noMatches')}
        >
          <Button type="button" variant="secondary" onClick={clear}>
            {t('admin.aiProviders.clearFilters')}
          </Button>
        </EmptyState>
      ) : (
        <GroupedList>
          {models.slice(0, limit).map((model) => (
            <GroupedListRow key={model.id}>
              <div className="flex min-w-0 flex-1 flex-col gap-2 lg:flex-row lg:items-center lg:gap-4">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <bdi
                    dir="ltr"
                    className="font-mono text-sm font-medium break-all text-foreground rtl:text-end"
                  >
                    {model.modelKey}
                  </bdi>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
                    <span>
                      {t('admin.aiProviders.models.routing', {
                        tier: model.priceTier,
                        priority: model.priority,
                      })}
                    </span>
                    {model.costInputPerMtok > 0 || model.costOutputPerMtok > 0 ? (
                      <bdi dir="ltr">
                        ${model.costInputPerMtok} / ${model.costOutputPerMtok}
                      </bdi>
                    ) : null}
                    {model.missingSince ? (
                      <Badge variant="warning">{t('admin.aiProviders.missing')}</Badge>
                    ) : null}
                    {model.addedManually ? (
                      <Badge variant="neutral">{t('admin.aiProviders.addedManually')}</Badge>
                    ) : null}
                  </span>
                </div>
                <div className="lg:w-80 lg:shrink-0">
                  <ModelAbilities model={model} />
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {model.addedManually ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`${t('admin.aiProviders.deleteModel.action')}: ${model.modelKey}`}
                    title={t('admin.aiProviders.deleteModel.action')}
                    onClick={() => onDelete(model)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`${t('admin.aiProviders.edit')}: ${model.modelKey}`}
                  title={t('admin.aiProviders.edit')}
                  onClick={() => onEdit(model)}
                >
                  <Pencil className="size-4" aria-hidden="true" />
                </Button>
                <Switch
                  checked={model.enabled}
                  disabled={isBusy(model) || (model.capabilities.length === 0 && !model.enabled)}
                  aria-label={model.modelKey}
                  onCheckedChange={(checked) => onToggle(model, checked)}
                />
              </div>
            </GroupedListRow>
          ))}
        </GroupedList>
      )}

      {models.length > limit ? (
        <Button
          type="button"
          variant="secondary"
          className="self-center"
          onClick={() => setLimit(limit + PAGE_SIZE)}
        >
          {t('admin.aiProviders.models.more', { count: models.length - limit })}
        </Button>
      ) : null}
    </section>
  )
}
