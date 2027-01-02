import { FileText, Image } from 'lucide-react'

/** A file of a message that is not a picture, or a picture that could not be kept: its name (ACC-33). */
export default function Attachment({
  name,
  isImage,
  upload,
}: {
  name: string
  isImage: boolean
  /** Only while it goes up. */
  upload?: { percent: number | null }
}) {
  const Icon = isImage ? Image : FileText
  return (
    <span className="flex items-center gap-2">
      <Icon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
      <bdi className="min-w-0 truncate">{name}</bdi>
      {typeof upload?.percent === 'number' ? (
        <span dir="ltr" className="text-muted-foreground text-sm tabular-nums">
          {upload.percent}%
        </span>
      ) : null}
    </span>
  )
}
