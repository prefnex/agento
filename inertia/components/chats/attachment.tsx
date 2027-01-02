import { useState } from 'react'
import { FileText, Image, LoaderCircle } from 'lucide-react'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '~/components/ui/dialog'
import { useTranslation } from '~/hooks/use_translation'

/** Over a picture while it goes up. Without a number until the first part is there. */
export function UploadProgress({ percent }: { percent: number | null }) {
  return (
    <span className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/45 text-xs font-medium text-white">
      <LoaderCircle aria-hidden="true" className="size-5 animate-spin motion-reduce:animate-none" />
      {percent !== null ? <span dir="ltr">{percent}%</span> : null}
    </span>
  )
}

/**
 * The file of a message: a picture as itself, and any other file, or a picture
 * that could not be kept, as its name (ACC-33).
 */
export default function Attachment({
  name,
  isImage,
  url,
  upload,
}: {
  name: string
  isImage: boolean
  url: string | null
  /** Only while it goes up. */
  upload?: { percent: number | null }
}) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  if (!url) {
    const Icon = isImage ? Image : FileText
    return (
      <span className="flex items-center gap-1.5">
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <bdi className="min-w-0 truncate">{name}</bdi>
        {typeof upload?.percent === 'number' ? <span dir="ltr">{upload.percent}%</span> : null}
      </span>
    )
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label={t('conversations.chats.openPicture', { name })}
        className="focus-visible:ring-ring relative my-1 block overflow-hidden rounded-lg outline-none focus-visible:ring-2"
      >
        <img src={url} alt={name} className="max-h-64 max-w-full object-contain" />
        {upload ? <UploadProgress percent={upload.percent} /> : null}
      </button>
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent className="w-auto max-w-[min(64rem,100%)] p-3">
          <DialogTitle className="truncate pe-12 pb-3 text-sm">
            <bdi>{name}</bdi>
          </DialogTitle>
          <DialogClose aria-label={t('conversations.chats.closePicture')} className="top-0 end-1" />
          <img
            src={url}
            alt={name}
            className="max-h-[80dvh] max-w-full rounded-xl object-contain"
          />
        </DialogContent>
      </Dialog>
    </>
  )
}
