import { useEffect, useState } from 'react'
import { router } from '@inertiajs/react'
import { Check, Eye, Square } from 'lucide-react'
import { toast } from 'sonner'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { Switch } from '~/components/ui/switch'
import { useTranslation } from '~/hooks/use_translation'
import {
  openScreenControlPermissions,
  readScreenControlSupport,
  saveScreenControl,
  type ScreenControlSupport,
} from '~/lib/screen_control'
import type { Data } from '@generated/data'

type DeviceRow = Data.Settings.SecuritySettings['devices'][number]
type Assistant = { name: string; avatarPreset: string }

const NOTICES = [
  { key: 'session', Icon: Check },
  { key: 'stop', Icon: Square },
  { key: 'privacy', Icon: Eye },
] as const

/** What this device's system allows, read again when the user comes back from its settings. */
function useLocalSupport(isCurrent: boolean): ScreenControlSupport | null {
  const [support, setSupport] = useState<ScreenControlSupport | null>(null)
  useEffect(() => {
    if (!isCurrent) return
    const read = () => {
      readScreenControlSupport().then(setSupport, () => setSupport(null))
    }
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [isCurrent])
  return support
}

/**
 * Screen control of one device, under it in the devices list (P026 SCN-01,
 * SCN-30). It changes only from that device; the others show its state.
 */
export default function ScreenControlRow({
  device,
  assistant,
}: {
  device: DeviceRow
  assistant: Assistant
}) {
  const { t } = useTranslation()
  const support = useLocalSupport(device.isCurrent)
  const [isAsking, setIsAsking] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const text = (key: string) =>
    t(`settings.security.screenControl.${key}`, { name: assistant.name })

  // A browser, or a server or an app from before this.
  if (support === null && !device.screenControlSupport) {
    return null
  }

  const enabled = device.screenControlEnabled
  // Null for another device, whose own app is the one that knows more.
  const state = support && !enabled && support !== 'unsupported' ? 'off' : support

  const save = async (next: boolean) => {
    if (support === null) return
    setIsSaving(true)
    try {
      await saveScreenControl(next, support)
      setIsAsking(false)
      router.reload()
    } catch {
      toast.error(text('failed'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="flex w-full flex-col gap-2 rounded-lg bg-muted px-4 py-2">
      <div className="flex min-h-11 items-center justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span id={`screen-control-${device.id}`} className="font-medium">
            {text('title')}
          </span>
          <span className="text-sm text-muted-foreground">
            {text(state === null ? 'otherDevice' : `states.${state}`)}
          </span>
        </div>
        {support === null ? (
          <Badge
            variant={enabled ? 'success' : 'neutral'}
            className={enabled ? undefined : 'bg-card'}
          >
            {text(enabled ? 'on' : 'off')}
          </Badge>
        ) : support === 'unsupported' && !enabled ? (
          <Badge className="bg-card">{text('unsupported')}</Badge>
        ) : (
          <Switch
            checked={enabled}
            disabled={isSaving}
            aria-labelledby={`screen-control-${device.id}`}
            onCheckedChange={(next) => (next ? setIsAsking(true) : void save(false))}
          />
        )}
      </div>

      {state === 'permission_required' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
          <span className="text-sm">{text('permissions')}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="bg-card"
            onClick={() => {
              openScreenControlPermissions().catch(() => toast.error(text('failed')))
            }}
          >
            {text('openSystemSettings')}
          </Button>
        </div>
      ) : null}

      <Dialog open={isAsking} onOpenChange={setIsAsking}>
        <DialogContent className="glass-thick max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-4">
              <AssistantAvatar preset={assistant.avatarPreset} size={56} />
              <DialogTitle>{text('ask.title')}</DialogTitle>
            </div>
          </DialogHeader>
          <ul className="mt-4 flex flex-col gap-4">
            {NOTICES.map(({ key, Icon }) => (
              <li key={key} className="flex items-start gap-3">
                <Icon aria-hidden="true" className="mt-1 size-4 shrink-0" />
                <span>{text(`ask.${key}`)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={isSaving}
              aria-busy={isSaving}
              onClick={() => void save(true)}
            >
              {text('ask.confirm')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={isSaving}
              onClick={() => setIsAsking(false)}
            >
              {text('ask.cancel')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
