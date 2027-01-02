import { useState } from 'react'
import { Head, router } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { AlertTriangle, ExternalLink, Loader2, Plus, RefreshCw, Server, Trash2 } from 'lucide-react'
import AdminLayout from '~/layouts/admin'
import {
  CAPABILITIES,
  CapabilityPicker,
  type AiModel,
  type Capability,
  type Provider,
} from '~/components/admin/ai_providers/capabilities'
import ModelList from '~/components/admin/ai_providers/model_list'
import ProviderList from '~/components/admin/ai_providers/provider_list'
import { AiProviderBrandIcon } from '~/components/common/brand_icons'
import FunctionModels from '~/components/admin/function_models'
import EmptyState from '~/components/common/empty_state'
import PageHeader from '~/components/common/page_header'
import Segmented from '~/components/common/segmented'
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
import { Card } from '~/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Switch } from '~/components/ui/switch'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

const TABS = ['providers', 'functions', 'voice'] as const
type Tab = (typeof TABS)[number]

type ProviderKindOption = {
  id: 'openai' | 'anthropic' | 'google' | 'pollinations' | 'opencode' | 'opencode_go' | 'custom'
  sdkProvider: 'openai' | 'anthropic' | 'google' | 'openai_compatible'
  preset: 'pollinations' | 'opencode' | 'opencode_go' | null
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
    id: 'opencode_go',
    sdkProvider: 'openai_compatible',
    preset: 'opencode_go',
    defaultName: 'OpenCode Go',
    keyUrl: 'https://opencode.ai/docs/go',
    supportsByok: true,
    fixedBaseUrl: 'https://opencode.ai/inference/go/openai/v1',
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
    return (
      PROVIDER_KIND_OPTIONS.find((item) => item.preset !== null && item.preset === preset) ??
      PROVIDER_KIND_OPTIONS[PROVIDER_KIND_OPTIONS.length - 1]
    )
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
  voices: string[]
  enabled: boolean
}

/** The open tab and provider live in the address, so a reload or a link keeps them. */
function queryParam(name: string): string | null {
  return typeof window === 'undefined'
    ? null
    : new URLSearchParams(window.location.search).get(name)
}

function setQueryParam(name: string, value: string) {
  const url = new URL(window.location.href)
  url.searchParams.set(name, value)
  window.history.replaceState(window.history.state, '', url.toString())
}

export default function AiProviders({ providers, functions, voiceWorker }: Data.Admin.AiProviders) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<Tab>(
    () => TABS.find((entry) => entry === queryParam('tab')) ?? 'providers'
  )
  const [selectedId, setSelectedId] = useState<string | null>(() => queryParam('provider'))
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
  const [providerToDelete, setProviderToDelete] = useState<Provider | null>(null)
  const [modelToDelete, setModelToDelete] = useState<AiModel | null>(null)
  const [newCapabilities, setNewCapabilities] = useState<Capability[]>(['chat'])

  const selectedProvider = providers.find((p) => p.id === selectedId) ?? providers[0] ?? null
  const isFetching = Boolean(busyIds[`fetch:${selectedProvider?.id}`])

  const selectProvider = (id: string) => {
    setSelectedId(id)
    setQueryParam('provider', id)
  }

  const selectTab = (next: string) => {
    setTab(next as Tab)
    setQueryParam('tab', next)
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
      voices: model.voices,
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

  const kindLabel = (provider: Provider) => {
    const option = kindOptionFor(provider.sdkProvider, provider.preset)
    const base = t(`admin.aiProviders.providerEditor.sdkProvider.${option.id}`)
    if (option.id === 'custom') {
      const host = hostFromUrl(provider.baseUrl)
      return host ? `${base} · ${host}` : base
    }
    return base
  }

  return (
    <>
      <Head title={t('admin.aiProviders.title')} />

      <div className="flex flex-col gap-1">
        <PageHeader
          title={t('admin.aiProviders.title')}
          actions={
            <Button type="button" onClick={openAddDialog}>
              <Plus className="size-4" aria-hidden="true" />
              <span>{t('admin.aiProviders.addProvider')}</span>
            </Button>
          }
        />
        <p className="text-sm text-muted-foreground">{t('admin.aiProviders.subtitle')}</p>
      </div>

      {providers.length === 0 ? (
        <EmptyState
          icon={<Server className="size-6" aria-hidden="true" />}
          title={t('admin.aiProviders.title')}
          description={t('admin.aiProviders.noProviders')}
        />
      ) : (
        <div className="flex flex-col gap-6">
          <Segmented
            ariaLabel={t('admin.aiProviders.title')}
            value={tab}
            onChange={selectTab}
            options={TABS.map((id) => ({ value: id, label: t(`admin.aiProviders.tabs.${id}`) }))}
          />

          {tab !== 'providers' ? (
            <FunctionModels
              functions={functions}
              group={tab === 'voice' ? 'voice' : 'text'}
              voiceWorker={voiceWorker}
            />
          ) : (
            <div className="flex flex-col gap-6">
              <ProviderList
                providers={providers}
                selectedId={selectedProvider?.id ?? null}
                onSelect={selectProvider}
              />

              {selectedProvider ? (
                <div className="flex min-w-0 flex-col gap-5">
                  <Card className="flex flex-row flex-wrap items-center justify-between gap-4 p-5">
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 dir="auto" className="text-lg font-semibold">
                          {selectedProvider.name}
                        </h2>
                        {!selectedProvider.enabled ? (
                          <Badge variant="neutral">{t('admin.aiProviders.disabled')}</Badge>
                        ) : selectedProvider.hasKey ? (
                          <Badge variant="success">{t('admin.aiProviders.ready')}</Badge>
                        ) : (
                          <Badge variant="warning">{t('admin.aiProviders.noKey')}</Badge>
                        )}
                        {selectedProvider.missingModelCount > 0 ? (
                          <Badge variant="warning">
                            <AlertTriangle aria-hidden="true" />
                            <span>
                              {t('admin.aiProviders.missingCount', {
                                count: selectedProvider.missingModelCount,
                              })}
                            </span>
                          </Badge>
                        ) : null}
                      </div>
                      <p className="truncate text-sm text-muted-foreground">
                        {kindLabel(selectedProvider)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={isFetching || !selectedProvider.hasKey}
                        aria-busy={isFetching}
                        onClick={() => fetchProviderModels(selectedProvider.id)}
                      >
                        {isFetching ? (
                          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw className="size-4" aria-hidden="true" />
                        )}
                        <span>
                          {isFetching
                            ? t('admin.aiProviders.fetching')
                            : t('admin.aiProviders.fetchModels')}
                        </span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => openEditProvider(selectedProvider)}
                      >
                        {t('admin.aiProviders.edit')}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-destructive"
                        aria-label={t('admin.aiProviders.deleteProvider.action')}
                        title={t('admin.aiProviders.deleteProvider.action')}
                        onClick={() => setProviderToDelete(selectedProvider)}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                      <Switch
                        checked={selectedProvider.enabled}
                        disabled={Boolean(busyIds[`provider:${selectedProvider.id}`])}
                        aria-label={selectedProvider.name}
                        onCheckedChange={(checked) =>
                          toggleProviderEnabled(selectedProvider, checked)
                        }
                      />
                    </div>
                  </Card>

                  <ModelList
                    key={selectedProvider.id}
                    provider={selectedProvider}
                    fetching={isFetching}
                    isBusy={(model) => Boolean(busyIds[`model:${model.id}`])}
                    onFetch={() => fetchProviderModels(selectedProvider.id)}
                    onAdd={openAddModel}
                    onToggle={toggleModelEnabled}
                    onEdit={openEditModel}
                    onDelete={setModelToDelete}
                  />
                </div>
              ) : null}
            </div>
          )}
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
                  setTab('providers')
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
        open={providerToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setProviderToDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('admin.aiProviders.deleteProvider.title', { name: providerToDelete?.name ?? '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('admin.aiProviders.deleteProvider.body')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {providerToDelete ? (
            <Form
              route="admin.aiProviders.destroy"
              routeParams={{ id: providerToDelete.id }}
              method="delete"
              options={{ preserveScroll: true }}
              onSuccess={() => setProviderToDelete(null)}
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('admin.aiProviders.modelEditor.cancel')}
                  </AlertDialogCancel>
                  <Button type="submit" variant="destructive" disabled={processing}>
                    {t('admin.aiProviders.deleteProvider.action')}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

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
                      {modelDraft.voices.length > 0 ? (
                        <details className="text-sm">
                          <summary className="cursor-pointer text-muted-foreground">
                            {t('admin.aiProviders.models.voices', {
                              count: modelDraft.voices.length,
                            })}
                          </summary>
                          <ul
                            dir="ltr"
                            className="mt-2 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto"
                          >
                            {modelDraft.voices.map((voice) => (
                              <li key={voice}>
                                <Badge>{voice}</Badge>
                              </li>
                            ))}
                          </ul>
                        </details>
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
