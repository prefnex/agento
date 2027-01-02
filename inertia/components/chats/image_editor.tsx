import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Circle, MoveUpRight, Pencil, Square, Undo2, type LucideIcon } from 'lucide-react'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle_group'
import { useTranslation } from '~/hooks/use_translation'
import {
  editedSize,
  isVisible,
  MARK_COLORS,
  MARK_TOOLS,
  paint,
  toFile,
  type ImageMark,
  type MarkColor,
  type MarkTool,
} from '~/lib/image_marks'
import { cn } from '~/lib/utils'

const ICONS: Record<MarkTool, LucideIcon> = {
  arrow: MoveUpRight,
  circle: Circle,
  box: Square,
  pen: Pencil,
}

/** Draws over a picture that was not sent yet, to point at something in it (ACC-50). */
export default function ImageEditor({
  file,
  url,
  onDone,
  onClose,
}: {
  file: File
  url: string
  onDone: (edited: File) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [hasFailed, setHasFailed] = useState(false)
  const [tool, setTool] = useState<MarkTool>('arrow')
  const [color, setColor] = useState<MarkColor>('red')
  const [marks, setMarks] = useState<readonly ImageMark[]>([])
  const [drawing, setDrawing] = useState<ImageMark | null>(null)

  useEffect(() => {
    let isOpen = true
    const loading = new Image()
    loading.onload = () => isOpen && setImage(loading)
    loading.onerror = () => isOpen && setHasFailed(true)
    loading.src = url
    return () => {
      isOpen = false
    }
  }, [url])

  useEffect(() => {
    if (image && canvasRef.current) {
      paint(canvasRef.current, image, drawing ? [...marks, drawing] : marks)
    }
  }, [image, marks, drawing])

  const pointOf = (event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget
    const shown = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - shown.left) * canvas.width) / shown.width,
      y: ((event.clientY - shown.top) * canvas.height) / shown.height,
    }
  }

  const finishMark = () => {
    if (drawing && canvasRef.current && isVisible(drawing, canvasRef.current)) {
      setMarks([...marks, drawing])
    }
    setDrawing(null)
  }

  const save = async () => {
    const edited = canvasRef.current && (await toFile(canvasRef.current, file))
    if (edited) {
      onDone(edited)
    } else {
      setHasFailed(true)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-w-3xl flex-col gap-4 p-4">
        <DialogHeader className="pe-12">
          <DialogTitle>{t('conversations.chats.editor.title')}</DialogTitle>
        </DialogHeader>
        <DialogClose aria-label={t('conversations.chats.editor.cancel')} />
        <div className="bg-muted grid min-h-40 place-items-center overflow-hidden rounded-xl">
          {image ? (
            <canvas
              ref={canvasRef}
              {...editedSize(image)}
              aria-label={t('conversations.chats.editor.canvas')}
              role="img"
              className="max-h-[60dvh] max-w-full cursor-crosshair touch-none"
              onPointerDown={(event) => {
                if (event.button !== 0) return
                event.currentTarget.setPointerCapture(event.pointerId)
                setDrawing({ tool, color, points: [pointOf(event)] })
              }}
              onPointerMove={(event) => {
                if (!drawing) return
                const point = pointOf(event)
                const points = tool === 'pen' ? drawing.points : drawing.points.slice(0, 1)
                setDrawing({ ...drawing, points: [...points, point] })
              }}
              onPointerUp={finishMark}
              onPointerCancel={() => setDrawing(null)}
            />
          ) : null}
        </div>
        {hasFailed ? (
          <p role="alert" className="text-destructive text-sm">
            {t('conversations.chats.editor.failed')}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <ToggleGroup
            aria-label={t('conversations.chats.editor.tools')}
            value={[tool]}
            onValueChange={([next]) => next && setTool(next as MarkTool)}
          >
            {MARK_TOOLS.map((each) => {
              const Icon = ICONS[each]
              const label = t(`conversations.chats.editor.${each}`)
              return (
                <ToggleGroupItem key={each} value={each} aria-label={label} title={label}>
                  <Icon aria-hidden="true" className="size-4" />
                </ToggleGroupItem>
              )
            })}
          </ToggleGroup>
          <div
            role="radiogroup"
            aria-label={t('conversations.chats.editor.colors')}
            className="flex items-center"
          >
            {(Object.keys(MARK_COLORS) as MarkColor[]).map((each) => (
              <button
                key={each}
                type="button"
                role="radio"
                aria-checked={color === each}
                aria-label={t(`conversations.chats.editor.${each}`)}
                title={t(`conversations.chats.editor.${each}`)}
                onClick={() => setColor(each)}
                className="focus-visible:ring-ring grid size-10 place-items-center rounded-full outline-none focus-visible:ring-2"
              >
                <span
                  style={{ backgroundColor: MARK_COLORS[each] }}
                  className={cn(
                    'size-6 rounded-full',
                    color === each && 'ring-foreground ring-offset-background ring-2 ring-offset-2'
                  )}
                />
              </button>
            ))}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={marks.length === 0}
            onClick={() => setMarks(marks.slice(0, -1))}
            aria-label={t('conversations.chats.editor.undo')}
            title={t('conversations.chats.editor.undo')}
          >
            <Undo2 aria-hidden="true" className="size-5" />
          </Button>
          <Button type="button" className="ms-auto" disabled={marks.length === 0} onClick={save}>
            {t('conversations.chats.editor.done')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
