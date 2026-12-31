/**
 * Where his head is in a picture of him, on the 720 scene that the clips and
 * the live face share: its middle, its tilt, and its size against the render.
 */
export interface Head {
  x: number
  y: number
  turn: number
  width: number
  height: number
}

/** The live face at rest. */
export const HEAD_AT_REST: Head = { x: 360, y: 380, turn: 0, width: 1, height: 1 }

const SCENE = 720
/** Past this he is on his way out of the picture, so there is nothing to follow. */
const FARTHEST = 250

/** Both pictures shrink around the bottom middle to make room for a hat. */
function zoomed(head: Head, zoom: number): Head {
  return { ...head, x: 360 + (head.x - 360) * zoom, y: SCENE + (head.y - SCENE) * zoom }
}

/** The head in one frame of a clip: see `POSE_SIZE` for what a pose holds. */
export function headOfPose(pose: readonly number[], zoom: number): Head {
  const [x, y, turn, width, height] = pose
  const [moveX, moveY, lean] = pose.slice(9)
  const [cos, sin] = [Math.cos(lean), Math.sin(lean)]
  const moved = {
    x: 360 + moveX + cos * (x - 360) - sin * (y - SCENE),
    y: SCENE + moveY + sin * (x - 360) + cos * (y - SCENE),
  }
  return zoomed({ ...moved, turn: turn + lean, width, height }, zoom)
}

/** The live head, from how it is drawn: moved, tilted around the neck, squashed. */
export function headOfLiveFace(
  moved: { x: number; y: number },
  tilt: number,
  scale: { x: number; y: number },
  zoom: number
): Head {
  const [neck, base] = [594, 666]
  const up = base + (HEAD_AT_REST.y - base) * scale.y - neck
  return zoomed(
    {
      x: 360 + moved.x - Math.sin(tilt) * up,
      y: neck + moved.y + Math.cos(tilt) * up,
      turn: tilt,
      width: scale.x,
      height: scale.y,
    },
    zoom
  )
}

export function headBetween(from: Head, to: Head, part: number): Head {
  if (Math.hypot(to.x - from.x, to.y - from.y) > FARTHEST) {
    return to
  }
  const mix = (a: number, b: number) => a + (b - a) * part
  return {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    turn: mix(from.turn, to.turn),
    width: mix(from.width, to.width),
    height: mix(from.height, to.height),
  }
}

/** The CSS transform that brings the head of a picture `size` px wide to `to`. */
export function moveHead(own: Head, to: Head, size: number): string {
  if (Math.hypot(to.x - own.x, to.y - own.y) > FARTHEST) {
    return ''
  }
  // From the middle of the picture, which is where CSS turns it around.
  const px = (at: number) => `${((at - SCENE / 2) * size) / SCENE}px`
  return (
    `translate(${px(to.x)}, ${px(to.y)}) rotate(${to.turn}rad) ` +
    `scale(${to.width / own.width}, ${to.height / own.height}) ` +
    `rotate(${-own.turn}rad) translate(${px(SCENE - own.x)}, ${px(SCENE - own.y)})`
  )
}

export const smooth = (part: number) => {
  const p = Math.min(1, Math.max(0, part))
  return p * p * (3 - 2 * p)
}

/** The last frames of a clip that repeats lead back to its first: two seconds. */
const CLOSING_FRAMES = 48

/**
 * Where the head should be in one frame of a clip that repeats. A clip that
 * does not end quite where it starts (`thinking`) would jump at every
 * repeat: near the end the head is led, little by little, to its start.
 */
export function closeLoop(head: Head, first: Head, last: Head, frame: number, frames: number) {
  const part = smooth(1 - (frames - 1 - frame) / Math.min(CLOSING_FRAMES, frames - 1))
  if (part === 0) {
    return head
  }
  const lead = (key: keyof Head) => head[key] + (first[key] - last[key]) * part
  return {
    x: lead('x'),
    y: lead('y'),
    turn: lead('turn'),
    width: lead('width'),
    height: lead('height'),
  }
}

/** The longest a swap takes. */
export const SWAP_MS = 500
const CAMERA_MS = 320
const LOWER_MS = 120
const RAISE_MS = 140

/**
 * How far a swap has come after `ms`, each part from 0 to 1. What he holds
 * goes down first, then the camera moves, and only then does what he holds
 * next come up: a hand that is already up while he shrinks reads as him
 * getting smaller in place.
 */
export function swapSteps(ms: number, lowers: boolean) {
  const cameraFrom = lowers ? LOWER_MS : 0
  const raiseFrom = lowers ? SWAP_MS - RAISE_MS : CAMERA_MS
  const part = (from: number, to: number) =>
    Math.min(1, Math.max(0, (ms - from) / Math.max(1, to - from)))
  return {
    lowered: lowers ? part(0, LOWER_MS) : 1,
    camera: part(cameraFrom, raiseFrom),
    raised: part(raiseFrom, SWAP_MS),
    isOver: ms >= SWAP_MS,
  }
}
