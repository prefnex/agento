import { AiProviderBrandIcon } from '~/components/common/brand_icons'
import type { Provider } from '~/components/admin/ai_providers/capabilities'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

/** The providers, one of which is open under the list. */
export default function ProviderList({
  providers,
  selectedId,
  onSelect,
}: {
  providers: Provider[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const { t } = useTranslation()
  return (
    <nav
      aria-label={t('admin.aiProviders.title')}
      className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3"
    >
      {providers.map((provider) => {
        const selected = provider.id === selectedId
        const state = !provider.enabled ? 'disabled' : provider.hasKey ? 'ready' : 'noKey'
        return (
          <button
            key={provider.id}
            type="button"
            aria-current={selected ? 'true' : undefined}
            onClick={() => onSelect(provider.id)}
            className={cn(
              'press flex min-w-0 items-center gap-3 rounded-xl border p-3 text-start transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              selected ? 'border-brand bg-card shadow-elevation-1' : 'border-border hover:bg-accent'
            )}
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
              <AiProviderBrandIcon
                sdkProvider={provider.sdkProvider}
                preset={provider.preset}
                className="size-5"
              />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span
                dir="auto"
                className={cn(
                  'truncate text-sm font-medium',
                  selected ? 'text-brand' : 'text-foreground'
                )}
              >
                {provider.name}
              </span>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    state === 'ready' && 'bg-success',
                    state === 'noKey' && 'bg-warning',
                    state === 'disabled' && 'bg-muted-foreground'
                  )}
                />
                <span className="truncate">
                  {t(`admin.aiProviders.${state}`)} ·{' '}
                  {t('admin.aiProviders.modelsOn', {
                    enabled: provider.enabledModelCount,
                    total: provider.modelCount,
                  })}
                </span>
              </span>
            </span>
          </button>
        )
      })}
    </nav>
  )
}
