import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import AdminLayout from '~/layouts/admin'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field'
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
import type { Data } from '@generated/data'

type Provider = Data.Admin.AiProviders['providers'][number]
type AiModel = Provider['models'][number]

const CAPABILITIES = ['chat', 'vision', 'embedding', 'transcribe', 'speech'] as const
type Capability = (typeof CAPABILITIES)[number]

interface ProviderDraft {
  id: string | null
  name: string
  sdkProvider: string
  apiKey: string
  hasKey: boolean
  enabled: boolean
}

interface ModelDraft {
  id: string
  providerId: string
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

export default function AiProviders({ providers }: Data.Admin.AiProviders) {
  const { t } = useTranslation()
  const [providerEditorOpen, setProviderEditorOpen] = useState(false)
  const [providerDraft, setProviderDraft] = useState<ProviderDraft | null>(null)
  const [modelEditorOpen, setModelEditorOpen] = useState(false)
  const [modelDraft, setModelDraft] = useState<ModelDraft | null>(null)

  const openCreateProvider = () => {
    setProviderDraft({
      id: null,
      name: '',
      sdkProvider: 'openai',
      apiKey: '',
      hasKey: false,
      enabled: true,
    })
    setProviderEditorOpen(true)
  }

  const openEditProvider = (provider: Provider) => {
    setProviderDraft({
      id: provider.id,
      name: provider.name,
      sdkProvider: provider.sdkProvider,
      apiKey: '',
      hasKey: provider.hasKey,
      enabled: provider.enabled,
    })
    setProviderEditorOpen(true)
  }

  const openEditModel = (model: AiModel) => {
    setModelDraft({
      id: model.id,
      providerId: model.providerId,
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
      if (!draft) {
        return draft
      }
      const capabilities = checked
        ? [...new Set([...draft.capabilities, capability])]
        : draft.capabilities.filter((entry) => entry !== capability)
      return { ...draft, capabilities }
    })
  }

  const renderProvider = (provider: Provider) => (
    <GroupedList key={provider.id} title={provider.name}>
      <GroupedListRow>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge variant={provider.hasKey ? 'neutral' : 'warning'}>
            {provider.hasKey ? t('admin.aiProviders.hasKey') : t('admin.aiProviders.noKey')}
          </Badge>
          {!provider.enabled ? (
            <Badge variant="neutral">{t('admin.aiProviders.disabled')}</Badge>
          ) : null}
          <span className="text-sm text-muted-foreground" dir="ltr">
            {provider.sdkProvider}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Form
            route="admin.aiProviders.fetchModels"
            routeParams={{ id: provider.id }}
            method="post"
          >
            {({ processing }) => (
              <Button type="submit" variant="secondary" size="sm" disabled={processing}>
                {processing ? t('admin.aiProviders.fetching') : t('admin.aiProviders.fetchModels')}
              </Button>
            )}
          </Form>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => openEditProvider(provider)}
          >
            {t('admin.aiProviders.edit')}
          </Button>
        </div>
      </GroupedListRow>

      {provider.models.length === 0 ? (
        <GroupedListRow>
          <p className="text-sm text-muted-foreground">{t('admin.aiProviders.noModels')}</p>
        </GroupedListRow>
      ) : (
        provider.models.map((model) => (
          <GroupedListRow key={model.id}>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                <span className="truncate" dir="ltr">
                  {model.modelKey}
                </span>
                {model.missingSince ? (
                  <Badge variant="warning">{t('admin.aiProviders.missing')}</Badge>
                ) : null}
                {!model.enabled ? (
                  <Badge variant="neutral">{t('admin.aiProviders.disabled')}</Badge>
                ) : null}
              </span>
              <span className="truncate text-sm text-muted-foreground" dir="ltr">
                {model.capabilities
                  .map((capability) => t(`admin.aiProviders.modelEditor.capability.${capability}`))
                  .join(' · ')}
                {` · ${model.priceTier} · #${model.priority}`}
              </span>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => openEditModel(model)}
            >
              {t('admin.aiProviders.edit')}
            </Button>
          </GroupedListRow>
        ))
      )}
    </GroupedList>
  )

  return (
    <>
      <Head title={t('admin.aiProviders.title')} />

      <div className="flex flex-col gap-6">
        <PageHeader title={t('admin.aiProviders.title')} />
        <p className="text-sm text-muted-foreground">{t('admin.aiProviders.subtitle')}</p>

        <div>
          <Button type="button" onClick={openCreateProvider}>
            {t('admin.aiProviders.addProvider')}
          </Button>
        </div>

        {providers.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('admin.aiProviders.noProviders')}</p>
        ) : (
          providers.map(renderProvider)
        )}
      </div>

      <Dialog open={providerEditorOpen} onOpenChange={setProviderEditorOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {providerDraft?.id
                ? t('admin.aiProviders.providerEditor.editTitle')
                : t('admin.aiProviders.providerEditor.createTitle')}
            </DialogTitle>
          </DialogHeader>

          {providerDraft ? (
            <Form
              {...(providerDraft.id
                ? {
                    route: 'admin.aiProviders.update' as const,
                    routeParams: { id: providerDraft.id },
                  }
                : { route: 'admin.aiProviders.store' as const })}
              onSuccess={() => setProviderEditorOpen(false)}
            >
              {({ errors, processing }) => (
                <div className="flex flex-col gap-4">
                  <Field>
                    <FieldLabel htmlFor="providerName">
                      {t('admin.aiProviders.providerEditor.name.label')}
                    </FieldLabel>
                    <Input
                      id="providerName"
                      name="name"
                      type="text"
                      dir="auto"
                      value={providerDraft.name}
                      onChange={(event) =>
                        setProviderDraft({ ...providerDraft, name: event.target.value })
                      }
                      aria-invalid={errors.name ? 'true' : 'false'}
                      aria-describedby={errors.name ? 'providerName-error' : undefined}
                    />
                    {errors.name && <FieldError id="providerName-error">{errors.name}</FieldError>}
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="sdkProvider">
                      {t('admin.aiProviders.providerEditor.sdkProvider.label')}
                    </FieldLabel>
                    <input type="hidden" name="sdkProvider" value={providerDraft.sdkProvider} />
                    <Select
                      value={providerDraft.sdkProvider}
                      onValueChange={(next) =>
                        setProviderDraft({
                          ...providerDraft,
                          sdkProvider: next ?? providerDraft.sdkProvider,
                        })
                      }
                      items={[
                        {
                          value: 'openai',
                          label: t('admin.aiProviders.providerEditor.sdkProvider.openai'),
                        },
                        {
                          value: 'anthropic',
                          label: t('admin.aiProviders.providerEditor.sdkProvider.anthropic'),
                        },
                      ]}
                    >
                      <SelectTrigger id="sdkProvider">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="openai">
                          {t('admin.aiProviders.providerEditor.sdkProvider.openai')}
                        </SelectItem>
                        <SelectItem value="anthropic">
                          {t('admin.aiProviders.providerEditor.sdkProvider.anthropic')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="apiKey">
                      {t('admin.aiProviders.providerEditor.apiKey.label')}
                    </FieldLabel>
                    <Input
                      id="apiKey"
                      name="apiKey"
                      type="password"
                      autoComplete="off"
                      dir="ltr"
                      value={providerDraft.apiKey}
                      placeholder={
                        providerDraft.hasKey
                          ? t('admin.aiProviders.providerEditor.apiKey.keptPlaceholder')
                          : t('admin.aiProviders.providerEditor.apiKey.placeholder')
                      }
                      onChange={(event) =>
                        setProviderDraft({ ...providerDraft, apiKey: event.target.value })
                      }
                      aria-invalid={errors.apiKey ? 'true' : 'false'}
                      aria-describedby={errors.apiKey ? 'apiKey-error' : 'apiKey-hint'}
                    />
                    {errors.apiKey ? (
                      <FieldError id="apiKey-error">{errors.apiKey}</FieldError>
                    ) : (
                      <FieldDescription id="apiKey-hint">
                        {t('admin.aiProviders.providerEditor.apiKey.hint')}
                      </FieldDescription>
                    )}
                  </Field>

                  <GroupedListRow className="px-0">
                    <div className="flex flex-col gap-1">
                      <FieldLabel htmlFor="providerEnabled">
                        {t('admin.aiProviders.providerEditor.enabled.label')}
                      </FieldLabel>
                      <FieldDescription>
                        {t('admin.aiProviders.providerEditor.enabled.hint')}
                      </FieldDescription>
                    </div>
                    <input
                      type="hidden"
                      name="enabled"
                      value={providerDraft.enabled ? 'true' : 'false'}
                    />
                    <Switch
                      id="providerEnabled"
                      checked={providerDraft.enabled}
                      onCheckedChange={(checked) =>
                        setProviderDraft({ ...providerDraft, enabled: checked })
                      }
                    />
                  </GroupedListRow>

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setProviderEditorOpen(false)}
                      disabled={processing}
                    >
                      {t('admin.aiProviders.providerEditor.cancel')}
                    </Button>
                    <Button type="submit" disabled={processing} aria-busy={processing}>
                      {t('admin.aiProviders.providerEditor.save')}
                    </Button>
                  </div>
                </div>
              )}
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>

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
              {({ errors, processing }) => (
                <div className="flex max-h-[70dvh] flex-col gap-4 overflow-y-auto">
                  <Field>
                    <FieldLabel>{t('admin.aiProviders.modelEditor.capabilities.label')}</FieldLabel>
                    <div className="flex flex-wrap gap-4">
                      {CAPABILITIES.map((capability) => (
                        <label
                          key={capability}
                          className="flex items-center gap-2 text-sm"
                          htmlFor={`capability-${capability}`}
                        >
                          <input
                            id={`capability-${capability}`}
                            type="checkbox"
                            name="capabilities[]"
                            value={capability}
                            checked={modelDraft.capabilities.includes(capability)}
                            onChange={(event) => toggleCapability(capability, event.target.checked)}
                          />
                          {t(`admin.aiProviders.modelEditor.capability.${capability}`)}
                        </label>
                      ))}
                    </div>
                    {errors.capabilities && (
                      <FieldError id="capabilities-error">{errors.capabilities}</FieldError>
                    )}
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="priceTier">
                      {t('admin.aiProviders.modelEditor.priceTier.label')}
                    </FieldLabel>
                    <Input
                      id="priceTier"
                      name="priceTier"
                      type="text"
                      dir="ltr"
                      value={modelDraft.priceTier}
                      onChange={(event) =>
                        setModelDraft({ ...modelDraft, priceTier: event.target.value })
                      }
                      aria-describedby="priceTier-hint"
                    />
                    <FieldDescription id="priceTier-hint">
                      {t('admin.aiProviders.modelEditor.priceTier.hint')}
                    </FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="priority">
                      {t('admin.aiProviders.modelEditor.priority.label')}
                    </FieldLabel>
                    <Input
                      id="priority"
                      name="priority"
                      type="number"
                      dir="ltr"
                      value={modelDraft.priority}
                      onChange={(event) =>
                        setModelDraft({ ...modelDraft, priority: event.target.value })
                      }
                      aria-describedby="priority-hint"
                    />
                    <FieldDescription id="priority-hint">
                      {t('admin.aiProviders.modelEditor.priority.hint')}
                    </FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="costInputPerMtok">
                      {t('admin.aiProviders.modelEditor.costInput.label')}
                    </FieldLabel>
                    <Input
                      id="costInputPerMtok"
                      name="costInputPerMtok"
                      type="number"
                      dir="ltr"
                      min={0}
                      step="any"
                      value={modelDraft.costInputPerMtok}
                      onChange={(event) =>
                        setModelDraft({ ...modelDraft, costInputPerMtok: event.target.value })
                      }
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="costOutputPerMtok">
                      {t('admin.aiProviders.modelEditor.costOutput.label')}
                    </FieldLabel>
                    <Input
                      id="costOutputPerMtok"
                      name="costOutputPerMtok"
                      type="number"
                      dir="ltr"
                      min={0}
                      step="any"
                      value={modelDraft.costOutputPerMtok}
                      onChange={(event) =>
                        setModelDraft({ ...modelDraft, costOutputPerMtok: event.target.value })
                      }
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="costCachePerMtok">
                      {t('admin.aiProviders.modelEditor.costCache.label')}
                    </FieldLabel>
                    <input
                      type="hidden"
                      name="costCachePerMtok"
                      value={
                        modelDraft.costCachePerMtok === '' ? 'null' : modelDraft.costCachePerMtok
                      }
                    />
                    <Input
                      id="costCachePerMtok"
                      type="number"
                      dir="ltr"
                      min={0}
                      step="any"
                      value={modelDraft.costCachePerMtok}
                      onChange={(event) =>
                        setModelDraft({ ...modelDraft, costCachePerMtok: event.target.value })
                      }
                      aria-describedby="costCache-hint"
                    />
                    <FieldDescription id="costCache-hint">
                      {t('admin.aiProviders.modelEditor.costCache.hint')}
                    </FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="costPerMinute">
                      {t('admin.aiProviders.modelEditor.costPerMinute.label')}
                    </FieldLabel>
                    <input
                      type="hidden"
                      name="costPerMinute"
                      value={modelDraft.costPerMinute === '' ? 'null' : modelDraft.costPerMinute}
                    />
                    <Input
                      id="costPerMinute"
                      type="number"
                      dir="ltr"
                      min={0}
                      step="any"
                      value={modelDraft.costPerMinute}
                      onChange={(event) =>
                        setModelDraft({ ...modelDraft, costPerMinute: event.target.value })
                      }
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="embeddingDims">
                      {t('admin.aiProviders.modelEditor.embeddingDims.label')}
                    </FieldLabel>
                    <Input
                      id="embeddingDims"
                      name="embeddingDims"
                      type="number"
                      dir="ltr"
                      min={1}
                      value={modelDraft.embeddingDims}
                      onChange={(event) =>
                        setModelDraft({ ...modelDraft, embeddingDims: event.target.value })
                      }
                    />
                  </Field>

                  <GroupedListRow className="px-0">
                    <div className="flex flex-col gap-1">
                      <FieldLabel htmlFor="modelEnabled">
                        {t('admin.aiProviders.modelEditor.enabled.label')}
                      </FieldLabel>
                      <FieldDescription>
                        {t('admin.aiProviders.modelEditor.enabled.hint')}
                      </FieldDescription>
                    </div>
                    <input
                      type="hidden"
                      name="enabled"
                      value={modelDraft.enabled ? 'true' : 'false'}
                    />
                    <Switch
                      id="modelEnabled"
                      checked={modelDraft.enabled}
                      onCheckedChange={(checked) =>
                        setModelDraft({ ...modelDraft, enabled: checked })
                      }
                    />
                  </GroupedListRow>

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setModelEditorOpen(false)}
                      disabled={processing}
                    >
                      {t('admin.aiProviders.modelEditor.cancel')}
                    </Button>
                    <Button type="submit" disabled={processing} aria-busy={processing}>
                      {t('admin.aiProviders.modelEditor.save')}
                    </Button>
                  </div>
                </div>
              )}
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

AiProviders.layout = [AdminLayout]
