import {
  CLOTH_STEPS,
  CUPS,
  EAR,
  EYE_DEPTH,
  HEAD_DOME,
  WEAR_BOX,
  hexToRgb,
  loadImage,
  sideInFront,
  type CharacterLook,
} from '~/lib/character_look'

/**
 * Draws one frame of a character clip in the user's look (ACC-28, ACC-36).
 *
 * A clip is a video of 640x960 frames, a grid of 320 squares: the left
 * column is the character, the right one is whatever passes in front of
 * his head (hands, the laptop, the glass). From the top, the rows are the
 * color, the opacity, and which parts are cloth (green) or have a color of
 * their own that never changes, like a mug (blue). Accessories go between
 * the two columns, moved with the head by the pose measured for the frame,
 * so one set of clips serves every look. As he turns, the near side of
 * headphones and glasses comes forward and the far side goes behind the
 * head. WebGL, because this blends per pixel on every frame.
 */

/**
 * Head x, y, turn, width, height; then both eyes; then how far the whole
 * character moved (x, y, turn), which lets him leave the picture and come
 * back. See `poses.json`.
 */
export const POSE_SIZE = 12

const SCENE = 720

/** A spot of every clip that is this same gray in all its frames. */
const GRAY = { x: 20, y: 20, level: 90, tolerance: 40 }
/** The render's own middle of the head, and its eyes. */
const HEAD = { x: 360, y: 380 }
const EYES = { x: 360, y: 355, apart: 216 }

const vertexShader = `
attribute vec2 corner;
varying vec2 at;
void main() {
  at = vec2(corner.x, 1.0 - corner.y) * ${SCENE}.0;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`

const fragmentShader = `
precision highp float;
varying vec2 at;
uniform sampler2D clip;
uniform sampler2D hat;
uniform sampler2D eyes;
uniform float zoom;
uniform vec4 moved;
uniform bool still;
uniform bool pane;
uniform float drop;
uniform bool hasHat;
uniform bool hasEyes;
uniform bool wraps;
uniform bool clothHat;
uniform bool hasRamp;
uniform mat3 body;
uniform vec3 ramp[3];
uniform vec4 headAt;
uniform vec2 headScale;
uniform vec4 eyesAt;
uniform vec2 eyesScale;
uniform float turn;
uniform float hatHalf;
uniform bool cups;
uniform vec2 inFront;
uniform vec4 arms[2];
uniform vec3 armColor;
uniform float armWidth;

vec3 cell(vec2 p, float column, float row) {
  vec2 q = clamp(p / ${SCENE}.0, 0.0025, 0.9975);
  return texture2D(clip, vec2((q.x + column) / 2.0, (q.y + row) / 3.0)).rgb;
}

vec3 dye(vec3 c) {
  float light = dot(c, vec3(0.3, 0.59, 0.11));
  vec3 low = mix(ramp[0], ramp[1], clamp((light - ${CLOTH_STEPS[0]}) / ${(CLOTH_STEPS[1] - CLOTH_STEPS[0]).toFixed(3)}, 0.0, 1.0));
  return mix(low, ramp[2], clamp((light - ${CLOTH_STEPS[1]}) / ${(CLOTH_STEPS[2] - CLOTH_STEPS[1]).toFixed(3)}, 0.0, 1.0));
}

/** How much of the picture is cloth here. */
float clothAt(vec2 p, float column) {
  return clamp((cell(p, column, 2.0).g - 0.06) / 0.88, 0.0, 1.0);
}

vec4 layer(vec2 p, float column, float collar) {
  vec3 c = cell(p, column, 0.0);
  float a = clamp((cell(p, column, 1.0).g - 0.03) / 0.94, 0.0, 1.0);
  vec3 parts = cell(p, column, 2.0);
  float k = max(clothAt(p, column), collar);
  float own = clamp((parts.b - parts.g - 0.12) / 0.6, 0.0, 1.0);
  // Behind glass the cloth in front is hazy, so it reads lighter than it is.
  vec3 cloth = hasRamp ? dye(pane && column > 0.5 ? c * 0.45 : c) : c;
  return vec4(mix(mix(clamp(body * c, 0.0, 1.0), c, own), cloth, k) * a, a);
}

/** Past the sides of the clip his shoulders slope away instead of ending. */
vec2 past(vec2 p) {
  return vec2(p.x, p.y - max(0.0, max(-p.x, p.x - ${SCENE}.0)));
}

vec2 undo(vec2 p, vec4 place, vec2 size) {
  vec2 d = p - place.xy;
  return vec2(place.z * d.x + place.w * d.y, place.z * d.y - place.w * d.x) / size;
}

vec4 wear(sampler2D image, vec2 p) {
  vec2 q = (p - vec2(${WEAR_BOX.x.toFixed(3)}, ${WEAR_BOX.y.toFixed(3)})) / ${WEAR_BOX.size.toFixed(3)};
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return vec4(0.0);
  return texture2D(image, q);
}

/** A headphone: band and cups squeeze to the turned width, the near cup opens up. */
vec4 headphones(vec2 q) {
  float d = q.x - ${HEAD_DOME.cx}.0;
  float side = d < 0.0 ? -1.0 : 1.0;
  float toward = -side * turn;
  float at = ${CUPS.at}.0 * sqrt(1.0 - turn * turn);
  float spread = ${CUPS.half}.0 * (1.0 + (toward > 0.0 ? 0.45 : 0.3) * toward);
  float inner = at - spread;
  float base = abs(d) < inner
    ? abs(d) * ${CUPS.inner}.0 / inner
    : ${CUPS.at}.0 + (abs(d) - at) * ${CUPS.half}.0 / spread;
  return wear(hat, vec2(${HEAD_DOME.cx}.0 + side * base, q.y));
}

vec4 armsOf(vec2 p, vec2 shown) {
  vec4 result = vec4(0.0);
  for (int i = 0; i < 2; i++) {
    vec2 a = arms[i].xy;
    vec2 b = arms[i].zw - a;
    float along = clamp(dot(p - a, b) / max(dot(b, b), 1.0), 0.0, 1.0);
    vec2 off = p - a - b * along;
    float cover = 1.0 - smoothstep(armWidth * 0.5 - 1.2, armWidth * 0.5 + 1.2, length(off));
    float shade = 1.0 + 0.35 * smoothstep(0.0, armWidth * 0.5, -off.y) - 0.25 * smoothstep(0.0, armWidth * 0.5, off.y);
    cover *= i == 0 ? shown.x : shown.y;
    result = max(result, vec4(armColor * shade * cover, cover));
  }
  return result;
}

vec4 over(vec4 top, vec4 under) {
  return top + under * (1.0 - top.a);
}

void main() {
  vec2 p = vec2((at.x - 360.0) / zoom + 360.0, (at.y - ${SCENE}.0) / zoom + ${SCENE}.0);
  p = undo(p, moved, vec2(1.0)) + vec2(360.0, ${SCENE}.0);
  vec2 onHead = undo(p, headAt, headScale) + vec2(${HEAD.x}.0, ${HEAD.y}.0);
  vec2 inClip = past(p);
  // Only the collar stands beside his cheeks: its lit rim is cloth, not him.
  vec2 d = (onHead - vec2(${HEAD_DOME.cx}.0, ${HEAD_DOME.cy}.0)) / vec2(${HEAD_DOME.rx}.0, ${HEAD_DOME.ry}.0);
  float far = length(d);
  float collar = smoothstep(1.03, 1.06, far) * (1.0 - smoothstep(1.2, 1.24, far))
    * smoothstep(430.0, 450.0, onHead.y) * (1.0 - smoothstep(580.0, 610.0, onHead.y));
  vec4 result = inClip.y < 0.0 ? vec4(0.0) : layer(inClip, 0.0, collar);
  // His body was filmed with what he holds on it. While that is lowered, its
  // place is left open, for the live face behind this picture to show there.
  if (drop > 0.0 && inClip.y >= 0.0) result *= 1.0 - layer(inClip, 1.0, 0.0).a;
  vec4 clothes = clothHat && inClip.y >= 0.0 ? result * max(clothAt(inClip, 0.0), collar) : vec4(0.0);
  // What wraps the head hides his antennae, which can droop to its sides,
  // but not the arms he raises there to celebrate.
  if (wraps && onHead.y < ${HEAD_DOME.cy}.0) {
    float hidden = still ? smoothstep(0.68, 0.73, -d.y / max(far, 0.001)) : 1.0;
    result *= 1.0 - smoothstep(0.985, 1.0, far) * hidden;
  }
  // Everything on the far side was drawn first: the head hides it.
  if (hasEyes) result = over(result, armsOf(p, vec2(1.0)));
  if (cups) result = over(result, headphones(onHead));
  if (hasEyes) {
    result = over(armsOf(p, inFront), result);
    result = over(wear(eyes, undo(p, eyesAt, eyesScale) + vec2(${EYES.x}.0, ${EYES.y}.0)), result);
  }
  if (hasHat) {
    vec4 c;
    if (cups) {
      c = headphones(onHead) * (onHead.x < ${HEAD_DOME.cx}.0 ? inFront.x : inFront.y);
    } else {
      // The front follows his face while the outline stays around the head.
      // What wraps the head turns further, but stays put at the head's own
      // edge, so the back of the head never shows past it.
      float reach = hatHalf;
      float most = 0.22;
      if (wraps) {
        float up = clamp((${HEAD_DOME.cy}.0 - onHead.y) / ${HEAD_DOME.ry}.0, 0.0, 0.92);
        reach = ${HEAD_DOME.rx + 6}.0 * sqrt(1.0 - up * up);
        most = 0.38;
      }
      float side = clamp((onHead.x - ${HEAD_DOME.cx}.0) / reach, -1.0, 1.0);
      vec2 q = onHead - vec2(clamp(turn, -most, most) * reach * (1.0 - side * side), 0.0);
      // The front of the hood goes on down inside the collar's V.
      if (clothHat && abs(q.x - 350.0) < 56.0) q.y = min(q.y, 668.0);
      c = wear(hat, q);
      if (clothHat) {
        float hem = mix(738.0, 692.0, smoothstep(0.2, 0.4, abs(turn)));
        c *= 1.0 - smoothstep(hem - 14.0, hem, onHead.y);
      }
    }
    if (clothHat && hasRamp && c.a > 0.0) c.rgb = dye(c.rgb / c.a) * c.a;
    // A raised hood comes up out of the collar, so the clothes cover its end.
    result = over(clothes * smoothstep(470.0, 525.0, onHead.y), over(c, result));
  }
  vec2 front = pane || still ? at : past(p - vec2(0.0, drop));
  if (front.y >= 0.0) result = over(layer(front, 1.0, 0.0), result);
  gl_FragColor = result;
}`

export interface CharacterStage {
  /**
   * False, with nothing drawn, for a frame without its colors: one that is
   * still empty, or the green picture some video drivers on Linux hand over.
   */
  draw(video: HTMLVideoElement, pose: readonly number[]): boolean
  /** How far up what he holds is: 0 is below the picture, 1 in place. */
  raise(part: number): void
  dispose(): void
}

/**
 * Sets a canvas up for one clip in one look. `front` says how the front
 * column behaves: `glass` and `still` fill the picture whatever he does and
 * however far he shrinks to make room for a hat; by default it goes with him.
 */
export async function createCharacterStage(
  canvas: HTMLCanvasElement,
  look: CharacterLook,
  front?: 'glass' | 'still'
): Promise<CharacterStage> {
  const [hat, eyes] = await Promise.all([
    look.headwear ? loadImage(look.headwear.src) : null,
    look.eyewear ? loadImage(look.eyewear.src) : null,
  ])
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false })
  if (!gl) {
    throw new Error('WebGL is not available')
  }

  const program = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexShader],
    [gl.FRAGMENT_SHADER, fragmentShader],
  ] as const) {
    const shader = gl.createShader(type)
    if (!shader) {
      throw new Error('WebGL context was lost')
    }
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Character shader failed: ${gl.getProgramInfoLog(program) ?? ''}`)
  }
  gl.useProgram(program)
  const uniform = (name: string) => gl.getUniformLocation(program, name)

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
  const corner = gl.getAttribLocation(program, 'corner')
  gl.enableVertexAttribArray(corner)
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)

  const texture = (unit: number, name: string) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.uniform1i(uniform(name), unit)
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  for (const [index, image] of [hat, eyes].entries()) {
    texture(index + 1, index === 0 ? 'hat' : 'eyes')
    if (image) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    }
  }
  texture(0, 'clip')
  const clip = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null
  const clipBuffer = gl.createFramebuffer()
  const pixel = new Uint8Array(4)
  const keptItsColors = () => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, clipBuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, clip, 0)
    gl.readPixels(GRAY.x, GRAY.y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return pixel.subarray(0, 3).every((c) => Math.abs(c - GRAY.level) <= GRAY.tolerance)
  }

  const m = look.body ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]
  gl.uniformMatrix3fv(uniform('body'), false, [
    m[0],
    m[3],
    m[6],
    m[1],
    m[4],
    m[7],
    m[2],
    m[5],
    m[8],
  ])
  gl.uniform1i(uniform('hasRamp'), look.cloth ? 1 : 0)
  if (look.cloth) {
    gl.uniform3fv(uniform('ramp'), look.cloth.flat())
  }
  gl.uniform1f(uniform('zoom'), look.headwear?.zoom ?? 1)
  gl.uniform1i(uniform('pane'), front === 'glass' ? 1 : 0)
  gl.uniform1i(uniform('still'), front === 'still' ? 1 : 0)
  gl.uniform1i(uniform('hasHat'), hat ? 1 : 0)
  gl.uniform1i(uniform('hasEyes'), eyes ? 1 : 0)
  gl.uniform1i(uniform('wraps'), look.headwear?.wrap ? 1 : 0)
  gl.uniform1i(uniform('clothHat'), look.headwear?.cloth ? 1 : 0)
  gl.uniform1i(uniform('cups'), look.headwear?.cups ? 1 : 0)
  gl.uniform1f(uniform('hatHalf'), look.headwear?.half ?? 1)
  if (look.eyewear) {
    gl.uniform3fv(uniform('armColor'), hexToRgb(look.eyewear.arm))
    gl.uniform1f(uniform('armWidth'), look.eyewear.armWidth)
  }
  const at = {
    drop: uniform('drop'),
    moved: uniform('moved'),
    head: uniform('headAt'),
    headScale: uniform('headScale'),
    eyes: uniform('eyesAt'),
    eyesScale: uniform('eyesScale'),
    turn: uniform('turn'),
    inFront: uniform('inFront'),
    arms: uniform('arms'),
  }

  let hasDrawn = false
  const render = () => {
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  return {
    draw(video, pose) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video)
      if (!keptItsColors()) {
        return false
      }

      const [x, y, turn, width, height, leftX, leftY, rightX, rightY, moveX, moveY, lean] = pose
      gl.uniform4f(at.moved, 360 + moveX, SCENE + moveY, Math.cos(lean), Math.sin(lean))
      const cos = Math.cos(turn)
      const sin = Math.sin(turn)
      gl.uniform4f(at.head, x, y, cos, sin)
      gl.uniform2f(at.headScale, width, height)

      const midX = (leftX + rightX) / 2
      const midY = (leftY + rightY) / 2
      const apart = Math.hypot(rightX - leftX, rightY - leftY)
      gl.uniform4f(at.eyes, midX, midY, (rightX - leftX) / apart, (rightY - leftY) / apart)
      gl.uniform2f(at.eyesScale, apart / EYES.apart, height)
      // How far the face has turned from the middle of the head, as a sine.
      const aside = (cos * (midX - x) + sin * (midY - y)) / width / EYE_DEPTH
      const turned = Math.min(0.62, Math.max(-0.62, aside))
      gl.uniform1f(at.turn, turned)
      gl.uniform2f(at.inFront, sideInFront(-1, turned), sideInFront(1, turned))

      if (look.eyewear) {
        const { hinge, strap } = look.eyewear
        const reach = EAR.x * (strap ? 1 : Math.sqrt(1 - turned * turned))
        const tiltX = (rightX - leftX) / apart
        const tiltY = (rightY - leftY) / apart
        const ends: number[] = []
        for (const side of [-1, 1]) {
          const hingeX = (side * hinge.x * apart) / EYES.apart
          const hingeY = (hinge.y - EYES.y) * height
          const earX = side * reach * width
          const earY = (EAR.y - HEAD.y) * height
          ends.push(
            midX + tiltX * hingeX - tiltY * hingeY,
            midY + tiltY * hingeX + tiltX * hingeY,
            x + cos * earX - sin * earY,
            y + sin * earX + cos * earY
          )
        }
        gl.uniform4fv(at.arms, ends)
      }

      render()
      hasDrawn = true
      return true
    },
    raise(part) {
      gl.uniform1f(at.drop, (1 - part) * SCENE)
      // The last frame again: the video brings a new one only 24 times a second.
      if (hasDrawn) render()
    },
    dispose() {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
