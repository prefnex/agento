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
