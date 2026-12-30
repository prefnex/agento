import { useState } from 'react'
import { router } from '@inertiajs/react'
import { toast } from 'sonner'
import ScreenControlDialog, { type DeviceAccess } from '~/components/common/screen_control_dialog'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Switch } from '~/components/ui/switch'
import { useTranslation } from '~/hooks/use_translation'
import { useScreenControlSupport } from '~/hooks/use_screen_control_support'
import {
  openScreenControlPermissions,
  saveComputerWork,
  saveScreenControl,
} from '~/lib/screen_control'
import type { Data } from '@generated/data'

type DeviceRow = Data.Settings.SecuritySettings['devices'][number]
type Assistant = { name: string; avatarPreset: string }

/**
 * Screen control, or files and commands, of one device, under it in the
 * devices list (P026 SCN-01, P027 WRK-01). It changes only from that device;
 * the others show its state.
 */
export default function ScreenControlRow({
  kind = 'screen',
  device,
  assistant,
}: {
  kind?: DeviceAccess
  device: DeviceRow
  assistant: Assistant
}) {
  const { t } = useTranslation()
  const isWork = kind === 'work'
  const screenSupport = useScreenControlSupport(device.isCurrent)
  // Files and commands need nothing from the system's desktop.
  const support = isWork && screenSupport ? 'ready' : screenSupport
  const [isAsking, setIsAsking] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const text = (key: string) =>
    t(`settings.security.${isWork ? 'computerWork' : 'screenControl'}.${key}`, {
      name: assistant.name,
    })

  // A browser, or a server or an app from before this.
  if (support === null && !device.screenControlSupport) {
    return null
  }

  const enabled = isWork ? device.workEnabled : device.screenControlEnabled
  // Null for another device, whose own app is the one that knows more.
  const state = support && !enabled && support !== 'unsupported' ? 'off' : support

  const turnOff = async () => {
    if (support === null) return
    setIsSaving(true)
    try {
      await (isWork ? saveComputerWork : saveScreenControl)(false, screenSupport ?? support)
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
          <span id={`device-${kind}-${device.id}`} className="font-medium">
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
            aria-labelledby={`device-${kind}-${device.id}`}
            onCheckedChange={(next) => (next ? setIsAsking(true) : void turnOff())}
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

      {support ? (
        <ScreenControlDialog
          kind={kind}
          assistant={assistant}
          support={screenSupport ?? support}
          open={isAsking}
          onOpenChange={setIsAsking}
        />
      ) : null}
    </div>
  )
}
