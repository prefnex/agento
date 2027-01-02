/** What can be drawn over a picture before it is sent. */
export const MARK_TOOLS = ['arrow', 'circle', 'box', 'pen'] as const
export type MarkTool = (typeof MARK_TOOLS)[number]

/** Strong enough to be seen on any picture, by the user and by the model. */
export const MARK_COLORS = { red: '#ff3b30', yellow: '#ffcc00', green: '#34c759', blue: '#0a84ff' }
export type MarkColor = keyof typeof MARK_COLORS

export interface MarkPoint {
  x: number
  y: number
}

export interface ImageMark {
  tool: MarkTool
  color: MarkColor
  /** In pixels of the picture: every point for the pen, else where it starts and ends. */
  points: readonly MarkPoint[]
}

/** A larger picture is made smaller: the assistant sees no more in it. */
const LONGEST_SIDE = 2560
const MARKABLE = /^image\/(?:jpeg|png|webp)$/

export function isPicture(file: File | null): file is File {
  return file !== null && MARKABLE.test(file.type)
}

export function editedSize({ naturalWidth, naturalHeight }: HTMLImageElement) {
  const scale = Math.min(1, LONGEST_SIDE / Math.max(naturalWidth, naturalHeight))
  return { width: Math.round(naturalWidth * scale), height: Math.round(naturalHeight * scale) }
}

/** A tap leaves no mark. */
export function isVisible({ points }: ImageMark, canvas: HTMLCanvasElement): boolean {
  const [first] = points
  const least = lineWidth(canvas)
  return points.some(({ x, y }) => Math.hypot(x - first.x, y - first.y) > least)
}

function lineWidth({ width, height }: HTMLCanvasElement): number {
  return Math.max(3, Math.max(width, height) / 180)
}

export function paint(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  marks: readonly ImageMark[]
): void {
  const context = canvas.getContext('2d')
  if (!context) return
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.lineWidth = lineWidth(canvas)
  for (const mark of marks) {
    context.strokeStyle = MARK_COLORS[mark.color]
    context.beginPath()
    trace(context, mark)
    context.stroke()
  }
}

function trace(context: CanvasRenderingContext2D, { tool, points }: ImageMark): void {
  const start = points[0]
  const end = points[points.length - 1]
  const [width, height] = [end.x - start.x, end.y - start.y]
  if (tool === 'box') {
    context.rect(start.x, start.y, width, height)
  } else if (tool === 'circle') {
    const [centerX, centerY] = [start.x + width / 2, start.y + height / 2]
    context.ellipse(centerX, centerY, Math.abs(width / 2), Math.abs(height / 2), 0, 0, Math.PI * 2)
  } else {
    context.moveTo(start.x, start.y)
    for (const { x, y } of points) context.lineTo(x, y)
    if (tool === 'arrow') {
      const angle = Math.atan2(height, width)
      const head = Math.min(context.lineWidth * 6, Math.hypot(width, height) / 2)
      for (const side of [angle + Math.PI * 0.82, angle - Math.PI * 0.82]) {
        context.moveTo(end.x, end.y)
        context.lineTo(end.x + head * Math.cos(side), end.y + head * Math.sin(side))
      }
    }
  }
}

/** The picture with its marks, as a file to send. Null when the browser can't make one. */
export async function toFile(canvas: HTMLCanvasElement, original: File): Promise<File | null> {
  const isJpeg = original.type === 'image/jpeg'
  const type = isJpeg ? 'image/jpeg' : 'image/png'
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92))
  const name = isJpeg ? original.name : original.name.replace(/\.[^.]*$/, '') + '.png'
  return blob && new File([blob], name, { type })
}

/** A picture that is already on the page, as a file to draw on and send again. */
export async function pictureFile(image: HTMLImageElement, name: string): Promise<File | null> {
  const canvas = document.createElement('canvas')
  Object.assign(canvas, editedSize(image))
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
  const type = /\.jpe?g$/i.test(name) ? 'image/jpeg' : 'image/png'
  return toFile(canvas, new File([], name, { type }))
}
