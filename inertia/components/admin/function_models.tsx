import { useState } from 'react'
import { router } from '@inertiajs/react'
import { Database, Eye, MessageSquare } from 'lucide-react'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert_dialog'
import { Button } from '~/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

type FunctionEntry = Data.Admin.AiProviders['functions'][number]
type Option = FunctionEntry['options'][number]
type Choice = { modelId: string | null; fallbackModelId: string | null }

/** A select has no null value, so "automatic" and "no fallback" travel as this one. */
const NONE = 'none'

const ICONS: Record<string, typeof MessageSquare> = {
  chat: MessageSquare,
  vision: Eye,
  embedding: Database,
}

function ModelSelect({
  label,
  empty,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string
  empty: string
  value: string | null
  options: Option[]
  disabled: boolean
  onChange: (id: string | null) => void
}) {
  const { t } = useTranslation()
  const nameOf = (option: Option) => {
    const name = `${option.modelKey} · ${option.providerName}`
    return option.usable ? name : t('admin.aiProviders.functions.unavailable', { name })
  }
  const items = [
    { value: NONE, label: empty, disabled: false },
    ...options.map((option) => ({
      value: option.id,
      label: nameOf(option),
      disabled: !option.usable,
    })),
  ]
  return (
    <Select
      value={value ?? NONE}
      onValueChange={(next) => onChange(!next || next === NONE ? null : next)}
      items={items}
      disabled={disabled}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function FunctionRow({
  entry,
  busy,
  onChoose,
}: {
  entry: FunctionEntry
  busy: boolean
  onChoose: (choice: Choice) => void
}) {
  const { t } = useTranslation()
  const Icon = ICONS[entry.name] ?? MessageSquare
  const label = t(`admin.aiProviders.functions.${entry.name}.label`)
  const main = entry.options.find((option) => option.id === entry.modelId)
  const fallback = entry.options.find((option) => option.id === entry.fallbackModelId)
  // AIM-07: a fallback stays in the main model's price tier.
  const canFollow = (option: Option, of: Option) =>
    option.id !== of.id && option.priceTier === of.priceTier
  const fallbackOptions = main
    ? entry.options.filter((option) => option === fallback || canFollow(option, main))
    : []

  let warning: string | null = null
  if (entry.options.length === 0) {
    warning = t('admin.aiProviders.functions.noOptions')
  } else if (main && !main.usable) {
    warning = t('admin.aiProviders.functions.notUsed')
  } else if (main && fallback && !(fallback.usable && canFollow(fallback, main))) {
    warning = t('admin.aiProviders.functions.fallbackNotUsed')
  }

  const chooseMain = (id: string | null) => {
    const next = entry.options.find((option) => option.id === id)
    const keeps = next && fallback?.usable && canFollow(fallback, next)
    onChoose({ modelId: id, fallbackModelId: keeps ? fallback.id : null })
  }

  return (
    <GroupedListRow className="flex-col items-stretch lg:flex-row lg:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-foreground text-sm font-medium">{label}</span>
          <span className="text-muted-foreground text-xs">
            {t(`admin.aiProviders.functions.${entry.name}.hint`)}
          </span>
          {warning ? <span className="text-warning text-xs">{warning}</span> : null}
        </div>
      </div>
      <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2 lg:w-[32rem]">
        <ModelSelect
          label={`${label}: ${t('admin.aiProviders.functions.model')}`}
          empty={t('admin.aiProviders.functions.automatic')}
          value={entry.modelId}
          options={entry.options}
          disabled={busy || entry.options.length === 0}
          onChange={chooseMain}
        />
        <ModelSelect
          label={`${label}: ${t('admin.aiProviders.functions.fallback')}`}
          empty={t('admin.aiProviders.functions.noFallback')}
          value={entry.fallbackModelId}
          options={fallbackOptions}
          disabled={busy || !main?.usable || fallbackOptions.length === 0}
          onChange={(id) => onChoose({ modelId: entry.modelId, fallbackModelId: id })}
        />
      </div>
    </GroupedListRow>
  )
}

/** Which model serves each function, and its fallback (P020 AIM-11). */
export default function FunctionModels({ functions }: { functions: FunctionEntry[] }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)
  const [toConfirm, setToConfirm] = useState<Choice | null>(null)

  const save = (name: string, choice: Choice) => {
    setBusy(name)
    router.put(`/admin/ai-providers/functions/${name}`, choice, {
      preserveScroll: true,
      onFinish: () => {
        setBusy(null)
        setToConfirm(null)
      },
    })
  }

  const choose = (entry: FunctionEntry, choice: Choice) => {
    // Another embedding model means everything stored is indexed again.
    if (entry.name === 'embedding' && choice.modelId !== entry.modelId) {
      setToConfirm(choice)
      return
    }
    save(entry.name, choice)
  }

  return (
    <>
      <GroupedList
        title={t('admin.aiProviders.functions.title')}
        description={t('admin.aiProviders.functions.description')}
      >
        {functions.map((entry) => (
          <FunctionRow
            key={entry.name}
            entry={entry}
            busy={busy === entry.name}
            onChoose={(choice) => choose(entry, choice)}
          />
        ))}
      </GroupedList>

      <AlertDialog
        open={toConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setToConfirm(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('admin.aiProviders.functions.confirm.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('admin.aiProviders.functions.confirm.body')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy !== null}>
              {t('admin.aiProviders.functions.confirm.cancel')}
            </AlertDialogCancel>
            <Button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                if (toConfirm) save('embedding', toConfirm)
              }}
            >
              {t('admin.aiProviders.functions.confirm.action')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
