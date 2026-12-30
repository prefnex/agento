import { useState } from 'react'
import { router } from '@inertiajs/react'
import { Check, Eye, Square } from 'lucide-react'
import { toast } from 'sonner'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { useTranslation } from '~/hooks/use_translation'
import { saveScreenControl, type ScreenControlSupport } from '~/lib/screen_control'

const NOTICES = [
  { key: 'session', Icon: Check },
  { key: 'stop', Icon: Square },
  { key: 'privacy', Icon: Eye },
] as const

/** Turns screen control on for this device, after saying what it means (P026 SCN-01, SCN-30). */
export default function ScreenControlDialog({
  assistant,
  support,
  open,
  onOpenChange,
}: {
  assistant: { name: string; avatarPreset: string }
  support: ScreenControlSupport
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [isSaving, setIsSaving] = useState(false)
  const text = (key: string) =>
    t(`settings.security.screenControl.${key}`, { name: assistant.name })

  const turnOn = async () => {
    setIsSaving(true)
    try {
      await saveScreenControl(true, support)
      onOpenChange(false)
      router.reload()
    } catch {
      toast.error(text('failed'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
            onClick={() => void turnOn()}
          >
            {text('ask.confirm')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={isSaving}
            onClick={() => onOpenChange(false)}
          >
            {text('ask.cancel')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
