import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, PenLine, X } from 'lucide-react'
import { Dialog, DialogClose, DialogLayer, DialogTitle } from '~/components/ui/dialog'
import { useTranslation } from '~/hooks/use_translation'
import { pictureFile } from '~/lib/image_marks'
import { cn } from '~/lib/utils'

export interface ChatPicture {
  name: string
  url: string
  /** Null for one that only this page still has. */
  downloadUrl: string | null
  /** Only while it goes up. Without a number until the first part is there. */
  upload?: { percent: number | null }
}

const MOST_SHOWN = 4
const RING = 2 * Math.PI * 20
const LAYER_BUTTON =
  'static grid size-11 place-items-center rounded-full text-white outline-none transition-colors hover:bg-white/15 hover:text-white focus-visible:ring-2 focus-visible:ring-white [&_svg]:size-5'

/** Over a picture while it goes up. */
export function UploadRing({ percent, className }: { percent: number | null; className?: string }) {
  const { t } = useTranslation()
  return (
    <span className="absolute inset-0 grid place-items-center bg-black/40">
      <svg
        viewBox="0 0 48 48"
        role="img"
        aria-label={t('conversations.chats.sending')}
        className={cn(
          'size-12 fill-none stroke-white',
          percent === null && 'animate-spin motion-reduce:animate-none',
          className
        )}
        strokeWidth="3"
        strokeLinecap="round"
      >
        <circle cx="24" cy="24" r="20" strokeOpacity=".28" />
        <circle
          cx="24"
          cy="24"
          r="20"
          transform="rotate(-90 24 24)"
          strokeDasharray={RING}
          strokeDashoffset={RING * (1 - (percent ?? 25) / 100)}
          className="transition-[stroke-dashoffset] motion-reduce:transition-none"
        />
      </svg>
    </span>
  )
}

function PictureTools({
  picture,
  readImage,
  onEdit,
  className,
}: {
  picture: ChatPicture
  /** The picture as it is on the page, which needs no second trip to the server. */
  readImage: () => HTMLImageElement | null
  onEdit?: (picture: File) => void
  className: string
}) {
  const { t } = useTranslation()
  const edit = async () => {
    const image = readImage()
    const file = image && (await pictureFile(image, picture.name))
    if (file) onEdit?.(file)
  }
  const download = t('conversations.chats.downloadPicture')
  return (
    <>
      {onEdit ? (
        <button
          type="button"
          onClick={edit}
          aria-label={t('conversations.chats.editor.open')}
          title={t('conversations.chats.editor.open')}
          className={className}
        >
          <PenLine aria-hidden="true" />
        </button>
      ) : null}
      <a
        href={picture.downloadUrl ?? picture.url}
        download={picture.name}
        // The app saves a picture of its own page only when a script asks for it.
        onClick={(event) => {
          if (!picture.downloadUrl && event.isTrusted) {
            event.preventDefault()
            event.currentTarget.click()
          }
        }}
        aria-label={download}
        title={download}
        className={className}
      >
        <Download aria-hidden="true" />
      </a>
    </>
  )
}

/** One picture over the whole page, with the others of its message beside it. */
function PictureViewer({
  pictures,
  at,
  onMove,
  onEdit,
  onClose,
}: {
  pictures: readonly ChatPicture[]
  at: number
  onMove: (at: number) => void
  onEdit?: (picture: File) => void
  onClose: () => void
}) {
  const { t, direction } = useTranslation()
  const imageRef = useRef<HTMLImageElement | null>(null)
  const picture = pictures[at]
  const forward = direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
  const back = direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft'
  const [Previous, Next] =
    direction === 'rtl' ? [ChevronRight, ChevronLeft] : [ChevronLeft, ChevronRight]
  const move = (to: number) => pictures[to] && onMove(to)

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogLayer
        onKeyDown={(event) => {
          if (event.key === forward) move(at + 1)
          if (event.key === back) move(at - 1)
        }}
        className="flex flex-col bg-[rgb(8_8_10/0.94)] text-white"
      >
        <div className="flex items-center gap-1 p-3">
          <DialogClose aria-label={t('conversations.chats.closePicture')} className={LAYER_BUTTON}>
            <X aria-hidden="true" />
          </DialogClose>
          <DialogTitle className="sr-only">{picture.name}</DialogTitle>
          {pictures.length > 1 ? (
            <span dir="ltr" className="px-2 text-sm tabular-nums">
              {at + 1} / {pictures.length}
            </span>
          ) : null}
          <span className="flex-1" />
          <PictureTools
            picture={picture}
            readImage={() => imageRef.current}
            onEdit={
              onEdit &&
              ((file) => {
                onClose()
                onEdit(file)
              })
            }
            className={LAYER_BUTTON}
          />
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 px-3 pb-10">
          {pictures.length > 1 ? (
            <button
              type="button"
              disabled={at === 0}
              onClick={() => move(at - 1)}
              aria-label={t('conversations.chats.previousPicture')}
              className={cn(LAYER_BUTTON, 'shrink-0 disabled:opacity-30')}
            >
              <Previous aria-hidden="true" />
            </button>
          ) : null}
          <img
            ref={imageRef}
            key={picture.url}
            src={picture.url}
            alt={picture.name}
            className="max-h-full min-h-0 max-w-full min-w-0 rounded-lg object-contain"
          />
          {pictures.length > 1 ? (
            <button
              type="button"
              disabled={at === pictures.length - 1}
              onClick={() => move(at + 1)}
              aria-label={t('conversations.chats.nextPicture')}
              className={cn(LAYER_BUTTON, 'shrink-0 disabled:opacity-30')}
            >
              <Next aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </DialogLayer>
    </Dialog>
  )
}

/**
 * The pictures of a message, with nothing around them: one in its own shape, several as
 * one group, and the rest behind the fourth (ACC-51). Each opens at its full size.
 */
export default function ChatPictures({
  pictures,
  onEdit,
}: {
  pictures: readonly ChatPicture[]
  /** Draws on it, to send it again. */
  onEdit?: (picture: File) => void
}) {
  const { t } = useTranslation()
  const [openAt, setOpenAt] = useState<number | null>(null)
  const firstRef = useRef<HTMLImageElement | null>(null)
  const shown = pictures.slice(0, MOST_SHOWN)
  const hidden = pictures.length - shown.length
  const [first] = pictures

  return (
    <div data-count={shown.length} className="chat-pictures group/pictures">
      {shown.map((picture, index) => (
        <button
          key={index}
          type="button"
          onClick={() => setOpenAt(index)}
          aria-label={t('conversations.chats.openPicture', { name: picture.name })}
          className="chat-picture outline-none"
        >
          <img ref={index === 0 ? firstRef : undefined} src={picture.url} alt={picture.name} />
          {picture.upload ? <UploadRing percent={picture.upload.percent} /> : null}
          {hidden > 0 && index === MOST_SHOWN - 1 ? (
            <span
              dir="ltr"
              className="absolute inset-0 grid place-items-center bg-black/55 text-2xl font-semibold text-white"
            >
              +{hidden}
            </span>
          ) : null}
        </button>
      ))}
      {pictures.length === 1 && !first.upload ? (
        <div className="absolute end-2.5 top-2.5 flex gap-1.5 opacity-0 transition-opacity group-focus-within/pictures:opacity-100 group-hover/pictures:opacity-100 pointer-coarse:hidden">
          <PictureTools
            picture={first}
            readImage={() => firstRef.current}
            onEdit={onEdit}
            className="grid size-9 place-items-center rounded-full bg-black/70 text-white outline-none focus-visible:ring-2 focus-visible:ring-white [&_svg]:size-4"
          />
        </div>
      ) : null}
      {openAt !== null && pictures[openAt] ? (
        <PictureViewer
          pictures={pictures}
          at={openAt}
          onMove={setOpenAt}
          onEdit={onEdit}
          onClose={() => setOpenAt(null)}
        />
      ) : null}
    </div>
  )
}
