import { useMemo, useState } from 'react'
import { Head, router } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import {
  AlertTriangle,
  AudioLines,
  Brain,
  Database,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Mic,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Volume2,
  Wrench,
} from 'lucide-react'
import AdminLayout from '~/layouts/admin'
import { AiProviderBrandIcon } from '~/components/common/brand_icons'
import FunctionModels from '~/components/admin/function_models'
import EmptyState from '~/components/common/empty_state'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert_dialog'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card, CardContent } from '~/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Switch } from '~/components/ui/switch'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'

type Provider = Data.Admin.AiProviders['providers'][number]
type AiModel = Provider['models'][number]

const CAPABILITIES = [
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
type Capability = (typeof CAPABILITIES)[number]

const CAPABILITY_ICONS: Record<Capability, typeof MessageSquare> = {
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

type StatusFilter = 'all' | 'enabled' | 'disabled' | 'missing'

type ProviderKindOption = {
  id: 'openai' | 'anthropic' | 'google' | 'pollinations' | 'opencode' | 'custom'
  sdkProvider: 'openai' | 'anthropic' | 'google' | 'openai_compatible'
  preset: 'pollinations' | 'opencode' | null
  defaultName: string
  keyUrl: string | null
  supportsByok: boolean
  fixedBaseUrl: string | null
}

const PROVIDER_KIND_OPTIONS: readonly ProviderKindOption[] = [
  {
    id: 'openai',
    sdkProvider: 'openai',
    preset: null,
    defaultName: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    supportsByok: true,
    fixedBaseUrl: null,
  },
  {
    id: 'anthropic',
    sdkProvider: 'anthropic',
    preset: null,
    defaultName: 'Anthropic',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    supportsByok: true,
    fixedBaseUrl: null,
  },
  {
    id: 'google',
    sdkProvider: 'google',
    preset: null,
    defaultName: 'Gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    supportsByok: true,
    fixedBaseUrl: null,
  },
  {
    id: 'pollinations',
    sdkProvider: 'openai_compatible',
    preset: 'pollinations',
    defaultName: 'Pollinations',
    keyUrl: 'https://enter.pollinations.ai',
    supportsByok: true,
    fixedBaseUrl: 'https://gen.pollinations.ai/v1',
  },
  {
    id: 'opencode',
    sdkProvider: 'openai_compatible',
    preset: 'opencode',
    defaultName: 'OpenCode',
    keyUrl: 'https://opencode.ai/docs/zen',
    supportsByok: true,
    fixedBaseUrl: 'https://opencode.ai/inference/openai/v1',
  },
  {
    id: 'custom',
    sdkProvider: 'openai_compatible',
    preset: null,
    defaultName: '',
    keyUrl: null,
    supportsByok: false,
    fixedBaseUrl: null,
  },
]

function kindOptionFor(sdkProvider: string, preset: string | null): ProviderKindOption {
  if (sdkProvider === 'openai_compatible') {
    if (preset === 'pollinations') return PROVIDER_KIND_OPTIONS[3]
    if (preset === 'opencode') return PROVIDER_KIND_OPTIONS[4]
    return PROVIDER_KIND_OPTIONS[5]
  }
  return (
    PROVIDER_KIND_OPTIONS.find((item) => item.sdkProvider === sdkProvider) ??
    PROVIDER_KIND_OPTIONS[0]
  )
}

function hostFromUrl(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

interface ProviderDraft {
  id: string | null
  kind: ProviderKindOption
  name: string
  baseUrl: string
  apiKey: string
  hasKey: boolean
  enabled: boolean
}

interface ModelDraft {
  id: string
  providerId: string
  modelKey: string
  capabilities: Capability[]
  priceTier: string
  priority: string
  costInputPerMtok: string
  costOutputPerMtok: string
  costCachePerMtok: string
  costPerMinute: string
  embeddingDims: string
  enabled: boolean
}

function initialSelectedProviderId(providers: Provider[]): string | null {
  if (providers.length === 0) return null
  if (typeof window !== 'undefined') {
    const param = new URLSearchParams(window.location.search).get('provider')
    if (param && providers.some((p) => p.id === param)) {
      return param
    }
  }
  return providers[0].id
}

function CapabilityPicker({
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
        return (
          <label
            key={capability}
            className={cn(
              'has-focus-visible:ring-ring/50 inline-flex cursor-pointer items-center gap-2 rounded-pill border px-3 py-1.5 text-xs transition-colors has-focus-visible:ring-[3px]',
              checked
                ? 'border-brand bg-brand/10 text-foreground'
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
            <span>{t(`admin.aiProviders.modelEditor.capability.${capability}`)}</span>
          </label>
        )
      })}
    </div>
  )
}

export default function AiProviders({ providers, functions }: Data.Admin.AiProviders) {
  const { t } = useTranslation()
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    initialSelectedProviderId(providers)
  )
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [capFilter, setCapFilter] = useState<Capability | null>(null)
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({})

  // Two-step Add provider dialog
  const [addOpen, setAddOpen] = useState(false)
  const [addStep, setAddStep] = useState<'pick' | 'form'>('pick')
  const [providerDraft, setProviderDraft] = useState<ProviderDraft | null>(null)
  const [editOpen, setEditOpen] = useState(false)

  // Model editor dialog
  const [modelEditorOpen, setModelEditorOpen] = useState(false)
  const [modelDraft, setModelDraft] = useState<ModelDraft | null>(null)

  // Add model by its ID (AIM-09)
  const [addModelOpen, setAddModelOpen] = useState(false)
  const [modelToDelete, setModelToDelete] = useState<AiModel | null>(null)
  const [newCapabilities, setNewCapabilities] = useState<Capability[]>(['chat'])

  const selectedProvider = providers.find((p) => p.id === selectedId) ?? providers[0] ?? null

  const selectProvider = (id: string) => {
    setSelectedId(id)
    setSearch('')
    setStatusFilter('all')
    setCapFilter(null)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.searchParams.set('provider', id)
      window.history.replaceState({}, '', url.toString())
    }
  }

  const openAddDialog = () => {
    setAddStep('pick')
    setProviderDraft(null)
    setAddOpen(true)
  }

  const pickKind = (option: ProviderKindOption) => {
    setProviderDraft({
      id: null,
      kind: option,
      name: option.defaultName,
      baseUrl: option.fixedBaseUrl ?? '',
      apiKey: '',
      hasKey: false,
      enabled: true,
    })
    setAddStep('form')
  }

  const openEditProvider = (provider: Provider) => {
    const kind = kindOptionFor(provider.sdkProvider, provider.preset)
    setProviderDraft({
      id: provider.id,
      kind,
      name: provider.name,
      baseUrl: provider.baseUrl ?? kind.fixedBaseUrl ?? '',
      apiKey: '',
      hasKey: provider.hasKey,
      enabled: provider.enabled,
    })
    setEditOpen(true)
  }

  const openAddModel = () => {
    setNewCapabilities(['chat'])
    setAddModelOpen(true)
  }

  const openEditModel = (model: AiModel) => {
    setModelDraft({
      id: model.id,
      providerId: model.providerId,
      modelKey: model.modelKey,
      capabilities: model.capabilities.filter((capability): capability is Capability =>
        (CAPABILITIES as readonly string[]).includes(capability)
      ),
      priceTier: model.priceTier,
      priority: String(model.priority),
      costInputPerMtok: String(model.costInputPerMtok),
      costOutputPerMtok: String(model.costOutputPerMtok),
      costCachePerMtok: model.costCachePerMtok === null ? '' : String(model.costCachePerMtok),
      costPerMinute: model.costPerMinute === null ? '' : String(model.costPerMinute),
      embeddingDims: String(model.embeddingDims),
      enabled: model.enabled,
    })
    setModelEditorOpen(true)
  }

  const toggleCapability = (capability: Capability, checked: boolean) => {
    setModelDraft((draft) => {
      if (!draft) return draft
      const capabilities = checked
        ? [...new Set([...draft.capabilities, capability])]
        : draft.capabilities.filter((entry) => entry !== capability)
      return { ...draft, capabilities }
    })
  }

  const setBusy = (key: string, value: boolean) => {
    setBusyIds((prev) => ({ ...prev, [key]: value }))
  }

  const toggleProviderEnabled = (provider: Provider, next: boolean) => {
    const key = `provider:${provider.id}`
    setBusy(key, true)
    router.patch(
      `/admin/ai-providers/${provider.id}`,
      { enabled: next },
      { preserveScroll: true, onFinish: () => setBusy(key, false) }
    )
  }

  const fetchProviderModels = (providerId: string) => {
    const key = `fetch:${providerId}`
    setBusy(key, true)
    router.post(
      `/admin/ai-providers/${providerId}/fetch-models`,
      {},
      { preserveScroll: true, onFinish: () => setBusy(key, false) }
    )
  }

  const toggleModelEnabled = (model: AiModel, next: boolean) => {
    const key = `model:${model.id}`
    setBusy(key, true)
    router.patch(
      `/admin/ai-providers/${model.providerId}/models/${model.id}`,
      { enabled: next },
      { preserveScroll: true, onFinish: () => setBusy(key, false) }
    )
  }

  const filteredModels = useMemo(() => {
    if (!selectedProvider) return []
    const q = search.trim().toLowerCase()
    return selectedProvider.models.filter((model) => {
      if (q && !model.modelKey.toLowerCase().includes(q)) return false
      if (statusFilter === 'enabled' && !model.enabled) return false
      if (statusFilter === 'disabled' && model.enabled) return false
      if (statusFilter === 'missing' && model.missingSince === null) return false
      if (capFilter && !model.capabilities.includes(capFilter)) return false
      return true
    })
  }, [selectedProvider, search, statusFilter, capFilter])

  const kindLabel = (provider: Provider) => {
    const option = kindOptionFor(provider.sdkProvider, provider.preset)
    const base = t(`admin.aiProviders.providerEditor.sdkProvider.${option.id}`)
    if (option.id === 'custom') {
      const host = hostFromUrl(provider.baseUrl)
      return host ? `${base} · ${host}` : base
    }
    return base
  }

  const hasActiveFilters = search.trim() !== '' || statusFilter !== 'all' || capFilter !== null

  return (
    <>
      <Head title={t('admin.aiProviders.title')} />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <PageHeader title={t('admin.aiProviders.title')} />
          <p className="text-sm text-muted-foreground">{t('admin.aiProviders.subtitle')}</p>
        </div>
        <Button type="button" onClick={openAddDialog}>
          <Plus className="size-4" aria-hidden="true" />
          <span>{t('admin.aiProviders.addProvider')}</span>
        </Button>
      </div>

      {providers.length === 0 ? (
        <EmptyState
          icon={<Server className="size-6" aria-hidden="true" />}
          title={t('admin.aiProviders.title')}
          description={t('admin.aiProviders.noProviders')}
        >
          <Button type="button" onClick={openAddDialog}>
            <Plus className="size-4" aria-hidden="true" />
            <span>{t('admin.aiProviders.addProvider')}</span>
          </Button>
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-8">
          <FunctionModels functions={functions} />

          {/* Provider cards grid */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {providers.map((provider) => {
              const selected = selectedProvider?.id === provider.id
              const fetching = Boolean(busyIds[`fetch:${provider.id}`])
              const toggling = Boolean(busyIds[`provider:${provider.id}`])
              return (
                <Card
                  key={provider.id}
                  className={cn(
                    'cursor-pointer transition-all motion-reduce:transition-none',
                    selected ? 'border-brand ring-brand/25 ring-2' : 'hover:border-border'
                  )}
                  onClick={() => selectProvider(provider.id)}
                >
                  <CardContent className="flex flex-col gap-4 p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="bg-muted/70 flex size-10 shrink-0 items-center justify-center rounded-xl">
                          <AiProviderBrandIcon
                            sdkProvider={provider.sdkProvider}
                            preset={provider.preset}
                            className="size-5"
                          />
                        </span>
                        <div className="min-w-0">
                          <p className="text-foreground truncate text-sm font-semibold">
                            {provider.name}
                          </p>
                          <p className="text-muted-foreground truncate text-xs">
                            {kindLabel(provider)}
                          </p>
                        </div>
                      </div>
                      <div onClick={(event) => event.stopPropagation()} className="shrink-0">
                        <Switch
                          checked={provider.enabled}
                          disabled={toggling}
                          aria-label={provider.name}
                          onCheckedChange={(checked) => toggleProviderEnabled(provider, checked)}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {!provider.enabled ? (
                        <Badge variant="neutral">{t('admin.aiProviders.disabled')}</Badge>
                      ) : provider.hasKey ? (
                        <Badge variant="success">{t('admin.aiProviders.ready')}</Badge>
                      ) : (
                        <Badge variant="warning">{t('admin.aiProviders.noKey')}</Badge>
                      )}
                      {provider.missingModelCount > 0 ? (
                        <Badge variant="warning">
                          <AlertTriangle className="size-3" aria-hidden="true" />
                          <span>
                            {t('admin.aiProviders.missingCount', {
                              count: provider.missingModelCount,
                            })}
                          </span>
                        </Badge>
                      ) : null}
                    </div>

                    <p className="text-muted-foreground text-xs tabular-nums">
                      {t('admin.aiProviders.modelsEnabled', {
                        enabled: provider.enabledModelCount,
                        total: provider.modelCount,
                      })}
                    </p>

                    {provider.modelCount > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {CAPABILITIES.map((cap) => {
                          const count = provider.models.filter((m) =>
                            m.capabilities.includes(cap)
                          ).length
                          if (count === 0) return null
                          const Icon = CAPABILITY_ICONS[cap]
                          return (
                            <span
                              key={cap}
                              className="bg-muted/60 text-muted-foreground inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-[11px] tabular-nums"
                            >
                              <Icon className="size-3" aria-hidden="true" />
                              <span>{t(`admin.aiProviders.modelEditor.capability.${cap}`)}</span>
                              <span className="text-foreground font-medium">{count}</span>
                            </span>
                          )
                        })}
                      </div>
                    ) : null}

                    <div
                      className="flex flex-wrap items-center gap-2 pt-1"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={fetching || !provider.hasKey}
                        onClick={() => fetchProviderModels(provider.id)}
                      >
                        {fetching ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw className="size-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {fetching
                            ? t('admin.aiProviders.fetching')
                            : t('admin.aiProviders.fetchModels')}
                        </span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => openEditProvider(provider)}
                      >
                        {t('admin.aiProviders.edit')}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>

          {/* Selected provider models panel */}
          {selectedProvider ? (
            <section className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <AiProviderBrandIcon
                    sdkProvider={selectedProvider.sdkProvider}
                    preset={selectedProvider.preset}
                    className="size-5 shrink-0"
                  />
                  <h2 className="text-foreground text-base font-semibold">
                    {t('admin.aiProviders.modelsFor')} · {selectedProvider.name}
                  </h2>
                  <Badge variant="neutral" className="tabular-nums">
                    {selectedProvider.modelCount}
                  </Badge>
                </div>

                {selectedProvider.models.length > 0 ? (
                  <div className="flex w-full items-center gap-2 sm:w-auto">
                    <div className="relative min-w-0 flex-1 sm:w-64">
                      <Search
                        className="text-muted-foreground pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2"
                        aria-hidden="true"
                      />
                      <Input
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={t('admin.aiProviders.searchPlaceholder')}
                        className="ps-9"
                        dir="ltr"
                      />
                    </div>
                    <Button type="button" variant="secondary" onClick={openAddModel}>
                      <Plus className="size-4" aria-hidden="true" />
                      <span>{t('admin.aiProviders.addModel')}</span>
                    </Button>
                  </div>
                ) : null}
              </div>

              {selectedProvider.models.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  {(['all', 'enabled', 'disabled', 'missing'] as const).map((status) => (
                    <Button
                      key={status}
                      type="button"
                      size="sm"
                      variant={statusFilter === status ? 'default' : 'secondary'}
                      onClick={() => setStatusFilter(status)}
                    >
                      {t(`admin.aiProviders.filters.${status}`)}
                    </Button>
                  ))}
                  <span className="bg-border mx-1 h-4 w-px" aria-hidden="true" />
                  {CAPABILITIES.map((capability) => {
                    const count = selectedProvider.models.filter((model) =>
                      model.capabilities.includes(capability)
                    ).length
                    const Icon = CAPABILITY_ICONS[capability]
                    return (
                      <Button
                        key={capability}
                        type="button"
                        size="sm"
                        variant={capFilter === capability ? 'default' : 'ghost'}
                        onClick={() =>
                          setCapFilter((current) => (current === capability ? null : capability))
                        }
                      >
                        <Icon className="size-3.5" aria-hidden="true" />
                        <span>{t(`admin.aiProviders.modelEditor.capability.${capability}`)}</span>
                        <span className="ms-1 text-[11px] opacity-70 tabular-nums">{count}</span>
                      </Button>
                    )
                  })}
                </div>
              ) : null}

              {selectedProvider.models.length === 0 ? (
                <EmptyState
                  icon={<RefreshCw className="size-5" aria-hidden="true" />}
                  title={t('admin.aiProviders.modelsFor')}
                  description={t('admin.aiProviders.noModels')}
                >
                  <Button
                    type="button"
                    disabled={
                      Boolean(busyIds[`fetch:${selectedProvider.id}`]) || !selectedProvider.hasKey
                    }
                    onClick={() => fetchProviderModels(selectedProvider.id)}
                  >
                    {t('admin.aiProviders.fetchModels')}
                  </Button>
                  <Button type="button" variant="secondary" onClick={openAddModel}>
                    <Plus className="size-4" aria-hidden="true" />
                    <span>{t('admin.aiProviders.addModel')}</span>
                  </Button>
                </EmptyState>
              ) : filteredModels.length === 0 ? (
                <EmptyState
                  icon={<Search className="size-5" aria-hidden="true" />}
                  title={t('admin.aiProviders.noMatches')}
                >
                  {hasActiveFilters ? (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setSearch('')
                        setStatusFilter('all')
                        setCapFilter(null)
                      }}
                    >
                      {t('admin.aiProviders.clearFilters')}
                    </Button>
                  ) : null}
                </EmptyState>
              ) : (
                <GroupedList>
                  {filteredModels.map((model) => {
                    const toggling = Boolean(busyIds[`model:${model.id}`])
                    return (
                      <GroupedListRow key={model.id}>
                        <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.3fr)_auto_auto] lg:items-center lg:gap-4">
                          {/* Model key */}
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span
                              dir="ltr"
                              className="text-foreground truncate font-mono text-sm font-medium"
                            >
                              {model.modelKey}
                            </span>
                            {model.missingSince ? (
                              <Badge variant="warning">{t('admin.aiProviders.missing')}</Badge>
                            ) : null}
                            {model.addedManually ? (
                              <Badge variant="neutral">
                                {t('admin.aiProviders.addedManually')}
                              </Badge>
                            ) : null}
                          </div>

                          {/* Supported capabilities with icons */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {model.capabilities.map((cap) => {
                              const Icon = CAPABILITY_ICONS[cap as Capability]
                              return (
                                <Badge key={cap} variant="neutral" className="gap-1">
                                  {Icon ? <Icon className="size-3" aria-hidden="true" /> : null}
                                  <span>
                                    {t(`admin.aiProviders.modelEditor.capability.${cap}`)}
                                  </span>
                                </Badge>
                              )
                            })}
                          </div>

                          {/* Tier & priority & cost */}
                          <div className="text-muted-foreground flex shrink-0 items-center gap-2 text-xs tabular-nums">
                            <span>
                              tier {model.priceTier} · #{model.priority}
                            </span>
                            {model.costInputPerMtok > 0 || model.costOutputPerMtok > 0 ? (
                              <span dir="ltr" className="text-foreground/80">
                                (${model.costInputPerMtok}/${model.costOutputPerMtok})
                              </span>
                            ) : null}
                          </div>

                          {/* Controls */}
                          <div className="flex shrink-0 items-center justify-end gap-3">
                            <Switch
                              checked={model.enabled}
                              disabled={toggling}
                              aria-label={model.modelKey}
                              onCheckedChange={(checked) => toggleModelEnabled(model, checked)}
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => openEditModel(model)}
                            >
                              {t('admin.aiProviders.edit')}
                            </Button>
                            {model.addedManually ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="size-9"
                                aria-label={t('admin.aiProviders.deleteModel.action')}
                                title={t('admin.aiProviders.deleteModel.action')}
                                onClick={() => setModelToDelete(model)}
                              >
                                <Trash2 className="size-4" aria-hidden="true" />
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      </GroupedListRow>
                    )
                  })}
                </GroupedList>
              )}
            </section>
          ) : null}
        </div>
      )}

      {/* Two-step Add provider dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {addStep === 'pick'
                ? t('admin.aiProviders.providerEditor.pickTitle')
                : t('admin.aiProviders.providerEditor.createTitle')}
            </DialogTitle>
          </DialogHeader>

          {addStep === 'pick' ? (
            <div className="flex flex-col gap-4">
              <p className="text-muted-foreground text-sm">
                {t('admin.aiProviders.providerEditor.pickSubtitle')}
              </p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {PROVIDER_KIND_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => pickKind(option)}
                    className="border-border hover:border-brand hover:bg-muted/50 flex flex-col items-center gap-2.5 rounded-xl border p-4 text-center transition-colors motion-reduce:transition-none"
                  >
                    <AiProviderBrandIcon
                      sdkProvider={option.sdkProvider}
                      preset={option.preset}
                      className="size-6"
                    />
                    <span className="text-foreground text-xs font-medium">
                      {t(`admin.aiProviders.providerEditor.sdkProvider.${option.id}`)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : providerDraft ? (
            <Form
              route="admin.aiProviders.store"
              method="post"
              onSuccess={(page) => {
                setAddOpen(false)
                const list = (page.props.providers ?? []) as Provider[]
                const createdId = new URLSearchParams(window.location.search).get('provider')
                const targetId = createdId ?? list[list.length - 1]?.id
                if (targetId) {
                  setSelectedId(targetId)
                  fetchProviderModels(targetId)
                }
              }}
            >
              {({ errors, processing }) => {
                const allErrors = errors as Record<string, string>
                return (
                  <div className="flex flex-col gap-4">
                    <div className="bg-muted/50 flex items-center gap-2.5 rounded-xl px-3 py-2">
                      <AiProviderBrandIcon
                        sdkProvider={providerDraft.kind.sdkProvider}
                        preset={providerDraft.kind.preset}
                        className="size-5 shrink-0"
                      />
                      <span className="text-sm font-medium">
                        {t(`admin.aiProviders.providerEditor.sdkProvider.${providerDraft.kind.id}`)}
                      </span>
                      <input
                        type="hidden"
                        name="sdkProvider"
                        value={providerDraft.kind.sdkProvider}
                      />
                      {providerDraft.kind.preset ? (
                        <input type="hidden" name="preset" value={providerDraft.kind.preset} />
                      ) : null}
                      <input type="hidden" name="enabled" value="true" />
                    </div>

                    <Field>
                      <FieldLabel htmlFor="add-provider-name">
                        {t('admin.aiProviders.providerEditor.name.label')}
                      </FieldLabel>
                      <Input
                        id="add-provider-name"
                        name="name"
                        defaultValue={providerDraft.name}
                        required
                      />
                      {allErrors.name ? <FieldError>{allErrors.name}</FieldError> : null}
                    </Field>

                    {providerDraft.kind.id === 'custom' ? (
                      <Field>
                        <FieldLabel htmlFor="add-provider-url">
                          {t('admin.aiProviders.providerEditor.baseUrl.label')}
                        </FieldLabel>
                        <Input
                          id="add-provider-url"
                          name="baseUrl"
                          type="url"
                          dir="ltr"
                          required
                          placeholder={t('admin.aiProviders.providerEditor.baseUrl.placeholder')}
                        />
                        <FieldDescription>
                          {t('admin.aiProviders.providerEditor.baseUrl.hint')}
                        </FieldDescription>
                        {allErrors.baseUrl ? <FieldError>{allErrors.baseUrl}</FieldError> : null}
                      </Field>
                    ) : providerDraft.kind.fixedBaseUrl ? (
                      <div className="text-muted-foreground flex flex-col gap-1 text-xs">
                        <span className="font-medium text-foreground">
                          {t('admin.aiProviders.providerEditor.baseUrl.label')}
                        </span>
                        <span dir="ltr" className="font-mono">
                          {providerDraft.kind.fixedBaseUrl}
                        </span>
                        <span>{t('admin.aiProviders.providerEditor.baseUrl.presetHint')}</span>
                      </div>
                    ) : null}

                    <Field>
                      <div className="flex items-center justify-between gap-2">
                        <FieldLabel htmlFor="add-provider-key">
                          {t('admin.aiProviders.providerEditor.apiKey.label')}
                        </FieldLabel>
                        {providerDraft.kind.keyUrl ? (
                          <a
                            href={providerDraft.kind.keyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-brand inline-flex items-center gap-1 text-xs font-medium hover:underline"
                          >
                            <span>{t('admin.aiProviders.providerEditor.apiKey.getKey')}</span>
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        ) : null}
                      </div>
                      <Input
                        id="add-provider-key"
                        name="apiKey"
                        type="password"
                        dir="ltr"
                        autoComplete="off"
                        required
                        placeholder={t('admin.aiProviders.providerEditor.apiKey.placeholder')}
                      />
                      <FieldDescription>
                        {t('admin.aiProviders.providerEditor.apiKey.hint')}
                      </FieldDescription>
                      {allErrors.apiKey ? <FieldError>{allErrors.apiKey}</FieldError> : null}
                    </Field>

                    {providerDraft.kind.supportsByok ? (
                      <p className="text-muted-foreground text-xs">
                        {t('admin.aiProviders.providerEditor.byokHint')}
                      </p>
                    ) : null}

                    <div className="flex items-center justify-between gap-2 pt-2">
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={processing}
                        onClick={() => setAddStep('pick')}
                      >
                        {t('admin.aiProviders.providerEditor.back')}
                      </Button>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={processing}
                          onClick={() => setAddOpen(false)}
                        >
                          {t('admin.aiProviders.providerEditor.cancel')}
                        </Button>
                        <Button type="submit" disabled={processing} aria-busy={processing}>
                          {processing ? <Loader2 className="size-4 animate-spin" /> : null}
                          <span>{t('admin.aiProviders.providerEditor.saveAndFetch')}</span>
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              }}
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Edit provider dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.aiProviders.providerEditor.editTitle')}</DialogTitle>
          </DialogHeader>

          {providerDraft?.id ? (
            <Form
              route="admin.aiProviders.update"
              routeParams={{ id: providerDraft.id }}
              method="patch"
              onSuccess={() => setEditOpen(false)}
            >
              {({ errors, processing }) => {
                const allErrors = errors as Record<string, string>
                return (
                  <div className="flex flex-col gap-4">
                    <div className="bg-muted/50 flex items-center gap-2.5 rounded-xl px-3 py-2">
                      <AiProviderBrandIcon
                        sdkProvider={providerDraft.kind.sdkProvider}
                        preset={providerDraft.kind.preset}
                        className="size-5 shrink-0"
                      />
                      <span className="text-sm font-medium">
                        {t(`admin.aiProviders.providerEditor.sdkProvider.${providerDraft.kind.id}`)}
                      </span>
                    </div>

                    <Field>
                      <FieldLabel htmlFor="edit-provider-name">
                        {t('admin.aiProviders.providerEditor.name.label')}
                      </FieldLabel>
                      <Input
                        id="edit-provider-name"
                        name="name"
                        defaultValue={providerDraft.name}
                        required
                      />
                      {allErrors.name ? <FieldError>{allErrors.name}</FieldError> : null}
                    </Field>

                    {providerDraft.kind.id === 'custom' ? (
                      <Field>
                        <FieldLabel htmlFor="edit-provider-url">
                          {t('admin.aiProviders.providerEditor.baseUrl.label')}
                        </FieldLabel>
                        <Input
                          id="edit-provider-url"
                          name="baseUrl"
                          type="url"
                          dir="ltr"
                          defaultValue={providerDraft.baseUrl}
                          required
                        />
                        <FieldDescription>
                          {t('admin.aiProviders.providerEditor.baseUrl.hint')}
                        </FieldDescription>
                        {allErrors.baseUrl ? <FieldError>{allErrors.baseUrl}</FieldError> : null}
                      </Field>
                    ) : providerDraft.kind.fixedBaseUrl ? (
                      <div className="text-muted-foreground flex flex-col gap-1 text-xs">
                        <span className="font-medium text-foreground">
                          {t('admin.aiProviders.providerEditor.baseUrl.label')}
                        </span>
                        <span dir="ltr" className="font-mono">
                          {providerDraft.kind.fixedBaseUrl}
                        </span>
                        <span>{t('admin.aiProviders.providerEditor.baseUrl.presetHint')}</span>
                      </div>
                    ) : null}

                    <Field>
                      <FieldLabel htmlFor="edit-provider-key">
                        {t('admin.aiProviders.providerEditor.apiKey.label')}
                      </FieldLabel>
                      <Input
                        id="edit-provider-key"
                        name="apiKey"
                        type="password"
                        dir="ltr"
                        autoComplete="off"
                        placeholder={
                          providerDraft.hasKey
                            ? t('admin.aiProviders.providerEditor.apiKey.keptPlaceholder')
                            : t('admin.aiProviders.providerEditor.apiKey.placeholder')
                        }
                      />
                      <FieldDescription>
                        {t('admin.aiProviders.providerEditor.apiKey.hint')}
                      </FieldDescription>
                      {allErrors.apiKey ? <FieldError>{allErrors.apiKey}</FieldError> : null}
                    </Field>

                    {providerDraft.kind.supportsByok ? (
                      <p className="text-muted-foreground text-xs">
                        {t('admin.aiProviders.providerEditor.byokHint')}
                      </p>
                    ) : null}

                    <div className="flex items-center justify-end gap-2 pt-2">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={processing}
                        onClick={() => setEditOpen(false)}
                      >
                        {t('admin.aiProviders.providerEditor.cancel')}
                      </Button>
                      <Button type="submit" disabled={processing} aria-busy={processing}>
                        {processing ? <Loader2 className="size-4 animate-spin" /> : null}
                        <span>{t('admin.aiProviders.providerEditor.save')}</span>
                      </Button>
                    </div>
                  </div>
                )
              }}
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Add model dialog */}
      <Dialog open={addModelOpen} onOpenChange={setAddModelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.aiProviders.modelEditor.addTitle')}</DialogTitle>
          </DialogHeader>

          {selectedProvider ? (
            <Form
              route="admin.aiProviders.addModel"
              routeParams={{ id: selectedProvider.id }}
              method="post"
              options={{ preserveScroll: true }}
              onSuccess={() => setAddModelOpen(false)}
            >
              {({ errors, processing }) => {
                const allErrors = errors as Record<string, string>
                return (
                  <div className="flex flex-col gap-5">
                    <Field>
                      <FieldLabel htmlFor="new-model-key">
                        {t('admin.aiProviders.modelEditor.modelKey.label')}
                      </FieldLabel>
                      <Input
                        id="new-model-key"
                        name="modelKey"
                        dir="ltr"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={255}
                        required
                      />
                      <FieldDescription>
                        {t('admin.aiProviders.modelEditor.modelKey.hint')}
                      </FieldDescription>
                      {allErrors.modelKey ? <FieldError>{allErrors.modelKey}</FieldError> : null}
                    </Field>

                    <section className="flex flex-col gap-2">
                      <h3 className="text-foreground text-xs font-semibold uppercase tracking-wide">
                        {t('admin.aiProviders.modelEditor.sections.capabilities')}
                      </h3>
                      <CapabilityPicker
                        value={newCapabilities}
                        onToggle={(capability, checked) =>
                          setNewCapabilities((current) =>
                            checked
                              ? [...current, capability]
                              : current.filter((entry) => entry !== capability)
                          )
                        }
                      />
                      {allErrors.capabilities ? (
                        <FieldError>{allErrors.capabilities}</FieldError>
                      ) : null}
                    </section>

                    <div className="flex items-center justify-end gap-2 pt-2">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={processing}
                        onClick={() => setAddModelOpen(false)}
                      >
                        {t('admin.aiProviders.modelEditor.cancel')}
                      </Button>
                      <Button
                        type="submit"
                        disabled={processing || newCapabilities.length === 0}
                        aria-busy={processing}
                      >
                        {processing ? <Loader2 className="size-4 animate-spin" /> : null}
                        <span>{t('admin.aiProviders.addModel')}</span>
                      </Button>
                    </div>
                  </div>
                )
              }}
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={modelToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setModelToDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('admin.aiProviders.deleteModel.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('admin.aiProviders.deleteModel.body', { model: modelToDelete?.modelKey ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {modelToDelete ? (
            <Form
              route="admin.aiProviders.deleteModel"
              routeParams={{ id: modelToDelete.providerId, modelId: modelToDelete.id }}
              method="delete"
              options={{ preserveScroll: true }}
              onFinish={() => setModelToDelete(null)}
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('admin.aiProviders.modelEditor.cancel')}
                  </AlertDialogCancel>
                  <Button type="submit" variant="destructive" disabled={processing}>
                    {t('admin.aiProviders.deleteModel.action')}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

      {/* Edit model dialog (grouped into Capabilities / Cost / Routing) */}
      <Dialog open={modelEditorOpen} onOpenChange={setModelEditorOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.aiProviders.modelEditor.editTitle')}</DialogTitle>
          </DialogHeader>

          {modelDraft ? (
            <Form
              route="admin.aiProviders.updateModel"
              routeParams={{ id: modelDraft.providerId, modelId: modelDraft.id }}
              method="patch"
              onSuccess={() => setModelEditorOpen(false)}
            >
              {({ errors, processing }) => {
                const allErrors = errors as Record<string, string>
                return (
                  <div className="flex flex-col gap-5">
                    <p dir="ltr" className="text-muted-foreground font-mono text-xs">
                      {modelDraft.modelKey}
                    </p>

                    {/* Capabilities */}
                    <section className="flex flex-col gap-2">
                      <h3 className="text-foreground text-xs font-semibold uppercase tracking-wide">
                        {t('admin.aiProviders.modelEditor.sections.capabilities')}
                      </h3>
                      <CapabilityPicker
                        value={modelDraft.capabilities}
                        onToggle={toggleCapability}
                      />
                      {allErrors.capabilities ? (
                        <FieldError>{allErrors.capabilities}</FieldError>
                      ) : null}
                    </section>

                    {/* Routing */}
                    <section className="flex flex-col gap-3">
                      <h3 className="text-foreground text-xs font-semibold uppercase tracking-wide">
                        {t('admin.aiProviders.modelEditor.sections.routing')}
                      </h3>
                      <div className="grid grid-cols-2 gap-3">
                        <Field>
                          <FieldLabel htmlFor="model-tier">
                            {t('admin.aiProviders.modelEditor.priceTier.label')}
                          </FieldLabel>
                          <Input
                            id="model-tier"
                            name="priceTier"
                            defaultValue={modelDraft.priceTier}
                            required
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="model-priority">
                            {t('admin.aiProviders.modelEditor.priority.label')}
                          </FieldLabel>
                          <Input
                            id="model-priority"
                            name="priority"
                            type="number"
                            defaultValue={modelDraft.priority}
                            required
                          />
                        </Field>
                      </div>
                      {modelDraft.capabilities.includes('embedding') ? (
                        <Field>
                          <FieldLabel htmlFor="model-embedding-dims">
                            {t('admin.aiProviders.modelEditor.embeddingDims.label')}
                          </FieldLabel>
                          <Input
                            id="model-embedding-dims"
                            name="embeddingDims"
                            type="number"
                            defaultValue={modelDraft.embeddingDims}
                          />
                        </Field>
                      ) : null}
                    </section>

                    {/* Cost */}
                    <section className="flex flex-col gap-3">
                      <h3 className="text-foreground text-xs font-semibold uppercase tracking-wide">
                        {t('admin.aiProviders.modelEditor.sections.cost')}
                      </h3>
                      <div className="grid grid-cols-2 gap-3">
                        <Field>
                          <FieldLabel htmlFor="model-cost-in">
                            {t('admin.aiProviders.modelEditor.costInput.label')}
                          </FieldLabel>
                          <Input
                            id="model-cost-in"
                            name="costInputPerMtok"
                            type="number"
                            step="any"
                            defaultValue={modelDraft.costInputPerMtok}
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="model-cost-out">
                            {t('admin.aiProviders.modelEditor.costOutput.label')}
                          </FieldLabel>
                          <Input
                            id="model-cost-out"
                            name="costOutputPerMtok"
                            type="number"
                            step="any"
                            defaultValue={modelDraft.costOutputPerMtok}
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="model-cost-cache">
                            {t('admin.aiProviders.modelEditor.costCache.label')}
                          </FieldLabel>
                          <Input
                            id="model-cost-cache"
                            name="costCachePerMtok"
                            type="number"
                            step="any"
                            defaultValue={modelDraft.costCachePerMtok}
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="model-cost-min">
                            {t('admin.aiProviders.modelEditor.costPerMinute.label')}
                          </FieldLabel>
                          <Input
                            id="model-cost-min"
                            name="costPerMinute"
                            type="number"
                            step="any"
                            defaultValue={modelDraft.costPerMinute}
                          />
                        </Field>
                      </div>
                    </section>

                    <div className="flex items-center justify-end gap-2 pt-2">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={processing}
                        onClick={() => setModelEditorOpen(false)}
                      >
                        {t('admin.aiProviders.modelEditor.cancel')}
                      </Button>
                      <Button type="submit" disabled={processing} aria-busy={processing}>
                        {processing ? <Loader2 className="size-4 animate-spin" /> : null}
                        <span>{t('admin.aiProviders.modelEditor.save')}</span>
                      </Button>
                    </div>
                  </div>
                )
              }}
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

AiProviders.layout = [AdminLayout]
