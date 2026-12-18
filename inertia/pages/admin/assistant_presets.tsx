import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import AdminLayout from '~/layouts/admin'
import { PresetPicker } from '~/components/common/segmented'
import AvatarBuilder from '~/components/assistant/avatar_builder'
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
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

type Preset = Data.Admin.AssistantPresets['presets'][number]
type PresetKind = Preset['kind']

interface PresetDraft {
  id: string | null
  kind: PresetKind
  labelAr: string
  labelEn: string
  instructions: string
  enabled: boolean
  sortOrder: string
}

export default function AssistantPresets({ presets, defaults }: Data.Admin.AssistantPresets) {
  const { t, locale } = useTranslation()
  const [editorOpen, setEditorOpen] = useState(false)
  const [draft, setDraft] = useState<PresetDraft | null>(null)
  const [presetToDelete, setPresetToDelete] = useState<Preset | null>(null)
  const [allowCustomDescription, setAllowCustomDescription] = useState(
    defaults.allowCustomDescription
  )
  const [defaultPersonalityPresetId, setDefaultPersonalityPresetId] = useState(
    defaults.defaultPersonalityPresetId ?? ''
  )
  const [defaultStylePresetId, setDefaultStylePresetId] = useState(
    defaults.defaultStylePresetId ?? ''
  )

  const openCreate = (kind: PresetKind) => {
    setDraft({
      id: null,
      kind,
      labelAr: '',
      labelEn: '',
      instructions: '',
      enabled: true,
      sortOrder: '0',
    })
    setEditorOpen(true)
  }

  const openEdit = (preset: Preset) => {
    setDraft({
      id: preset.id,
      kind: preset.kind,
      labelAr: preset.label.ar,
      labelEn: preset.label.en,
      instructions: preset.instructions,
      enabled: preset.enabled,
      sortOrder: String(preset.sortOrder),
    })
    setEditorOpen(true)
  }

  const localizedLabel = (preset: Preset) =>
    locale === 'ar' ? preset.label.ar || preset.label.en : preset.label.en || preset.label.ar

  const renderPresetList = (kind: PresetKind, titleKey: string, addKey: string) => (
    <GroupedList title={t(titleKey)}>
      {presets
        .filter((preset) => preset.kind === kind)
        .map((preset) => (
          <GroupedListRow key={preset.id}>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="flex items-center gap-2 text-sm font-medium">
                <span className="truncate">{localizedLabel(preset)}</span>
                {!preset.enabled ? (
                  <Badge variant="neutral">{t('admin.assistantPresets.disabled')}</Badge>
                ) : null}
              </span>
              <span dir="auto" className="truncate text-sm text-muted-foreground">
                {preset.instructions}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => openEdit(preset)}>
                {t('admin.assistantPresets.edit')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPresetToDelete(preset)}
              >
                {t('admin.assistantPresets.delete')}
              </Button>
            </div>
          </GroupedListRow>
        ))}
      <GroupedListRow>
        <Button type="button" variant="secondary" size="sm" onClick={() => openCreate(kind)}>
          {t(addKey)}
        </Button>
      </GroupedListRow>
    </GroupedList>
  )

  const enabledOptions = (kind: PresetKind) =>
    presets
      .filter((preset) => preset.kind === kind && preset.enabled)
      .map((preset) => ({ id: preset.id, label: localizedLabel(preset) }))

  return (
    <>
      <Head title={t('admin.assistantPresets.title')} />

      <div className="flex flex-col gap-6">
        <PageHeader title={t('admin.assistantPresets.title')} />
        <p className="text-sm text-muted-foreground">{t('admin.assistantPresets.subtitle')}</p>

        {renderPresetList(
          'personality',
          'admin.assistantPresets.personality.title',
          'admin.assistantPresets.personality.add'
        )}
        {renderPresetList(
          'style',
          'admin.assistantPresets.style.title',
          'admin.assistantPresets.style.add'
        )}

        <Form route="admin.assistantPresets.defaults.update">
          {({ errors, processing }) => (
            <div className="flex flex-col gap-6">
              <GroupedList title={t('admin.assistantPresets.defaults.title')}>
                <GroupedListRow>
                  <Field>
                    <FieldLabel htmlFor="defaultName">
                      {t('admin.assistantPresets.defaults.defaultName.label')}
                    </FieldLabel>
                    <Input
                      id="defaultName"
                      name="defaultName"
                      type="text"
                      dir="auto"
                      defaultValue={defaults.defaultName}
                      aria-invalid={errors.defaultName ? 'true' : 'false'}
                      aria-describedby={errors.defaultName ? 'defaultName-error' : undefined}
                    />
                    {errors.defaultName && (
                      <FieldError id="defaultName-error">{errors.defaultName}</FieldError>
                    )}
                  </Field>
                </GroupedListRow>

                <GroupedListRow>
                  <PresetPicker
                    id="defaultPersonalityPresetId"
                    name="defaultPersonalityPresetId"
                    label={t('admin.assistantPresets.defaults.defaultPersonality.label')}
                    value={defaultPersonalityPresetId}
                    onChange={setDefaultPersonalityPresetId}
                    options={enabledOptions('personality')}
                    noneLabel={t('admin.assistantPresets.noPreset')}
                  />
                </GroupedListRow>

                <GroupedListRow>
                  <PresetPicker
                    id="defaultStylePresetId"
                    name="defaultStylePresetId"
                    label={t('admin.assistantPresets.defaults.defaultStyle.label')}
                    value={defaultStylePresetId}
                    onChange={setDefaultStylePresetId}
                    options={enabledOptions('style')}
                    noneLabel={t('admin.assistantPresets.noPreset')}
                  />
                </GroupedListRow>

                <GroupedListRow className="flex-col items-stretch">
                  <FieldLabel>
                    {t('admin.assistantPresets.defaults.defaultAvatarPreset.label')}
                  </FieldLabel>
                  <AvatarBuilder name="defaultAvatarPreset" value={defaults.defaultAvatarPreset} />
                  {errors.defaultAvatarPreset && (
                    <FieldError id="defaultAvatarPreset-error">
                      {errors.defaultAvatarPreset}
                    </FieldError>
                  )}
                </GroupedListRow>

                <GroupedListRow>
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="allowCustomDescription">
                      {t('admin.assistantPresets.defaults.allowCustomDescription.label')}
                    </FieldLabel>
                    <FieldDescription>
                      {t('admin.assistantPresets.defaults.allowCustomDescription.hint')}
                    </FieldDescription>
                  </div>
                  <input
                    type="hidden"
                    name="allowCustomDescription"
                    value={allowCustomDescription ? 'true' : 'false'}
                  />
                  <Switch
                    id="allowCustomDescription"
                    checked={allowCustomDescription}
                    onCheckedChange={setAllowCustomDescription}
                  />
                </GroupedListRow>

                <GroupedListRow>
                  <Field>
                    <FieldLabel htmlFor="maxCustomDescriptionLength">
                      {t('admin.assistantPresets.defaults.maxCustomDescriptionLength.label')}
                    </FieldLabel>
                    <Input
                      id="maxCustomDescriptionLength"
                      name="maxCustomDescriptionLength"
                      type="number"
                      dir="ltr"
                      min={1}
                      defaultValue={defaults.maxCustomDescriptionLength}
                      aria-invalid={errors.maxCustomDescriptionLength ? 'true' : 'false'}
                      aria-describedby={
                        errors.maxCustomDescriptionLength
                          ? 'maxCustomDescriptionLength-error'
                          : undefined
                      }
                    />
                    {errors.maxCustomDescriptionLength && (
                      <FieldError id="maxCustomDescriptionLength-error">
                        {errors.maxCustomDescriptionLength}
                      </FieldError>
                    )}
                  </Field>
                </GroupedListRow>
              </GroupedList>

              <div className="flex justify-end">
                <Button type="submit" disabled={processing} aria-busy={processing}>
                  {t('admin.assistantPresets.defaults.save')}
                </Button>
              </div>
            </div>
          )}
        </Form>
      </div>

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {draft?.id
                ? t('admin.assistantPresets.editor.editTitle')
                : t('admin.assistantPresets.editor.createTitle')}
            </DialogTitle>
          </DialogHeader>

          {draft ? (
            <Form
              {...(draft.id
                ? {
                    route: 'admin.assistantPresets.update' as const,
                    routeParams: { id: draft.id },
                  }
                : { route: 'admin.assistantPresets.store' as const })}
              onSuccess={() => setEditorOpen(false)}
            >
              {({ errors, processing }) => (
                <div className="flex flex-col gap-4">
                  <Field>
                    <FieldLabel htmlFor="presetKind">
                      {t('admin.assistantPresets.editor.kind.label')}
                    </FieldLabel>
                    <input type="hidden" name="kind" value={draft.kind} />
                    <Select
                      value={draft.kind}
                      disabled={draft.id !== null}
                      onValueChange={(next) => setDraft({ ...draft, kind: next as PresetKind })}
                      items={[
                        {
                          value: 'personality',
                          label: t('admin.assistantPresets.editor.kind.personality'),
                        },
                        {
                          value: 'style',
                          label: t('admin.assistantPresets.editor.kind.style'),
                        },
                      ]}
                    >
                      <SelectTrigger id="presetKind">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="personality">
                          {t('admin.assistantPresets.editor.kind.personality')}
                        </SelectItem>
                        <SelectItem value="style">
                          {t('admin.assistantPresets.editor.kind.style')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="labelAr">
                      {t('admin.assistantPresets.editor.labelAr.label')}
                    </FieldLabel>
                    <Input
                      id="labelAr"
                      name="labelAr"
                      type="text"
                      dir="auto"
                      value={draft.labelAr}
                      onChange={(event) => setDraft({ ...draft, labelAr: event.target.value })}
                      aria-invalid={errors.labelAr ? 'true' : 'false'}
                      aria-describedby={errors.labelAr ? 'labelAr-error' : undefined}
                    />
                    {errors.labelAr && <FieldError id="labelAr-error">{errors.labelAr}</FieldError>}
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="labelEn">
                      {t('admin.assistantPresets.editor.labelEn.label')}
                    </FieldLabel>
                    <Input
                      id="labelEn"
                      name="labelEn"
                      type="text"
                      dir="auto"
                      value={draft.labelEn}
                      onChange={(event) => setDraft({ ...draft, labelEn: event.target.value })}
                      aria-invalid={errors.labelEn ? 'true' : 'false'}
                      aria-describedby={errors.labelEn ? 'labelEn-error' : undefined}
                    />
                    {errors.labelEn && <FieldError id="labelEn-error">{errors.labelEn}</FieldError>}
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="instructions">
                      {t('admin.assistantPresets.editor.instructions.label')}
                    </FieldLabel>
                    <Textarea
                      id="instructions"
                      name="instructions"
                      dir="auto"
                      value={draft.instructions}
                      onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
                      aria-invalid={errors.instructions ? 'true' : 'false'}
                      aria-describedby={errors.instructions ? 'instructions-error' : undefined}
                    />
                    {errors.instructions && (
                      <FieldError id="instructions-error">{errors.instructions}</FieldError>
                    )}
                  </Field>

                  <GroupedListRow className="px-0">
                    <div className="flex flex-col gap-1">
                      <FieldLabel htmlFor="presetEnabled">
                        {t('admin.assistantPresets.editor.enabled.label')}
                      </FieldLabel>
                      <FieldDescription>
                        {t('admin.assistantPresets.editor.enabled.hint')}
                      </FieldDescription>
                    </div>
                    <input type="hidden" name="enabled" value={draft.enabled ? 'true' : 'false'} />
                    <Switch
                      id="presetEnabled"
                      checked={draft.enabled}
                      onCheckedChange={(checked) => setDraft({ ...draft, enabled: checked })}
                    />
                  </GroupedListRow>

                  <Field>
                    <FieldLabel htmlFor="sortOrder">
                      {t('admin.assistantPresets.editor.sortOrder.label')}
                    </FieldLabel>
                    <Input
                      id="sortOrder"
                      name="sortOrder"
                      type="number"
                      dir="ltr"
                      min={0}
                      value={draft.sortOrder}
                      onChange={(event) => setDraft({ ...draft, sortOrder: event.target.value })}
                    />
                  </Field>

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setEditorOpen(false)}
                      disabled={processing}
                    >
                      {t('admin.assistantPresets.editor.cancel')}
                    </Button>
                    <Button type="submit" disabled={processing} aria-busy={processing}>
                      {t('admin.assistantPresets.editor.save')}
                    </Button>
                  </div>
                </div>
              )}
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={presetToDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPresetToDelete(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('admin.assistantPresets.deleteConfirm.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('admin.assistantPresets.deleteConfirm.body')}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {presetToDelete ? (
            <Form
              route="admin.assistantPresets.destroy"
              routeParams={{ id: presetToDelete.id }}
              method="delete"
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('admin.assistantPresets.editor.cancel')}
                  </AlertDialogCancel>
                  <Button type="submit" variant="destructive" disabled={processing}>
                    {t('admin.assistantPresets.deleteConfirm.confirm')}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

AssistantPresets.layout = [AdminLayout]
