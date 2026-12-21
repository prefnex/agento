import { useEffect, useRef, useState } from 'react'
import type { AssistantStatusState } from '~/components/assistant/assistant_avatar'
import { cn } from '~/lib/utils'

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const H = (hh: number, s: number, l: number, a = 1) =>
  `hsla(${((hh % 360) + 360) % 360},${s}%,${l}%,${a})`

/**
 * Sample the live computed `--brand` color from the document root using a
 * 1×1 canvas so CSS colors in any format (hex, RGB or OKLCH) resolve
 * accurately to HSL hue and saturation for the orb (P022, UI-20).
 */
function readThemeBrandHsl(): { hue: number; sat: number; isDark: boolean } {
  if (typeof window === 'undefined') {
    return { hue: 215, sat: 90, isDark: false }
  }
  const root = document.documentElement
  const isDark = root.getAttribute('data-scheme') === 'dark'
  const raw = getComputedStyle(root).getPropertyValue('--brand').trim()
  if (!raw) return { hue: 215, sat: 90, isDark }

  // Resolve any CSS color (including oklch) through the browser canvas engine.
  const probe = document.createElement('canvas')
  probe.width = 1
  probe.height = 1
  const pctx = probe.getContext('2d')
  if (!pctx) return { hue: 215, sat: 90, isDark }
  pctx.fillStyle = raw
  pctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = pctx.getImageData(0, 0, 1, 1).data
  const rr = r / 255
  const gg = g / 255
  const bb = b / 255
  const max = Math.max(rr, gg, bb)
  const min = Math.min(rr, gg, bb)
  const d = max - min
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (d > 0.001) {
    s = d / (1 - Math.abs(2 * l - 1))
    if (max === rr) h = ((gg - bb) / d) % 6
    else if (max === gg) h = (bb - rr) / d + 2
    else h = (rr - gg) / d + 4
    h = (h * 60 + 360) % 360
  }
  return { hue: h, sat: clamp(Math.round(s * 100), 8, 100), isDark }
}

/**
 * Interactive Liquid Glass Orb (reusable component):
 * - Automatically tracks the active site theme (`--brand`, `data-accent`, `data-scheme`).
 * - Smooth spring-like cursor tracking across the viewport.
 * - Click-triggered shockwave burst + idle/active breathing states.
 * - Respects `prefers-reduced-motion` (renders a crisp calm static frame).
 */
export default function LiquidGlassOrb({
  size = 180,
  status = 'idle',
  label = 'Agento assistant orb',
  className,
}: {
  size?: number
  status?: AssistantStatusState
  label?: string
  className?: string
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [clickedActive, setClickedActive] = useState(false)
  const activeRef = useRef(false)
  const burstAtRef = useRef(-10000)

  const isActive = status === 'working' || clickedActive

  useEffect(() => {
    activeRef.current = isActive
  }, [isActive])

  useEffect(() => {
    const stage = stageRef.current
    const canvas = canvasRef.current
    if (!stage || !canvas) return
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    let w = 0
    let h = 0
    let cx = 0
    let cy = 0
    let r = 0
    let px = 0
    let py = 0
    let tx = 0
    let ty = 0
    let last = 0
    let rafId = 0

    let brand = readThemeBrandHsl()
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

    const observer = new MutationObserver(() => {
      brand = readThemeBrandHsl()
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-accent', 'data-scheme', 'style', 'class'],
    })

    const resize = () => {
      const rect = stage.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = Math.max(1, Math.round(rect.width * dpr))
      h = Math.max(1, Math.round(rect.height * dpr))
      canvas.width = w
      canvas.height = h
      cx = w / 2
      cy = h / 2
      r = Math.min(w, h) * 0.335
    }

    const radial = (
      x: number,
      y: number,
      inner: number,
      outer: number,
      stops: Array<[number, string]>
    ) => {
      const g = ctx.createRadialGradient(x, y, inner, x, y, outer)
      for (const [pos, color] of stops) g.addColorStop(pos, color)
      return g
    }

    const ellipseGlow = (
      x: number,
      y: number,
      rx: number,
      ry: number,
      rot: number,
      stops: Array<[number, string]>,
      alpha = 1
    ) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(rot)
      ctx.scale(rx, ry)
      ctx.globalAlpha = alpha
      ctx.fillStyle = radial(-0.2, -0.25, 0.01, 1.25, stops)
      ctx.beginPath()
      ctx.arc(0, 0, 1, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }

    const drawFrame = (now: number) => {
      const dt = Math.min(0.04, (now - last) / 1000 || 0.016)
      last = now
      const time = reducedMotion ? 0 : now * 0.001
      const active = activeRef.current
      const { hue, sat, isDark } = brand

      // Monochrome graphite theme stays gracefully neutral instead of tinting cyan.
      const isMono = sat < 14
      const sBase = isMono ? 6 : Math.max(sat, 72)

      const ease = 1 - Math.pow(0.0008, dt)
      px += (tx - px) * ease
      py += (ty - py) * ease

      ctx.clearRect(0, 0, w, h)

      const burst = clamp(1 - (now - burstAtRef.current) / 1050, 0, 1)
      const breathe = reducedMotion
        ? 1
        : 1 + Math.sin(time * (active ? 2.2 : 1.05)) * (active ? 0.02 : 0.009)
      const rr = r * breathe

      // Ambient color emissions radiating gently outward from the inner liquid fields.
      ctx.save()
      const emitScale = active ? 1.35 : 1.0
      const emitOffsets = [
        { ang: time * 0.55 + px * 0.6, dh: -18, dist: 0.76, size: 0.86, a: isDark ? 0.36 : 0.28 },
        {
          ang: time * 0.48 + 2.1 - px * 0.5,
          dh: 10,
          dist: 0.74,
          size: 0.82,
          a: isDark ? 0.32 : 0.25,
        },
        {
          ang: time * 0.42 + 4.2 + py * 0.5,
          dh: 32,
          dist: 0.78,
          size: 0.78,
          a: isDark ? 0.28 : 0.22,
        },
      ]
      for (const em of emitOffsets) {
        const ex = cx + Math.cos(em.ang) * rr * em.dist + px * rr * 0.14
        const ey = cy + Math.sin(em.ang * 1.1) * rr * em.dist + py * rr * 0.14
        const er = rr * em.size * (1 + burst * 0.24)
        const alpha = Math.min(0.6, em.a * emitScale + burst * 0.18)
        const emitGrad = radial(ex, ey, 0, er, [
          [0, H(hue + em.dh, sBase, isDark ? 72 : 76, alpha)],
          [0.45, H(hue + em.dh + 8, sBase, isDark ? 62 : 72, alpha * 0.42)],
          [1, H(hue + em.dh, sBase, 68, 0)],
        ])
        ctx.fillStyle = emitGrad
        ctx.beginPath()
        ctx.arc(ex, ey, er, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()

      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, rr, 0, Math.PI * 2)
      ctx.clip()

      // Transparent glass core.
      ctx.fillStyle = isDark ? 'rgba(255,255,255,.07)' : 'rgba(248,251,255,.32)'
      ctx.fillRect(cx - rr, cy - rr, rr * 2, rr * 2)

      // Broad liquid color fields driven by the theme hue & cursor inertia.
      const driftX =
        Math.sin(time * (active ? 1.55 : 0.72)) * (active ? 0.19 : 0.11) +
        px * (active ? 0.34 : 0.19)
      const driftY =
        Math.cos(time * (active ? 1.32 : 0.63)) * (active ? 0.17 : 0.1) +
        py * (active ? 0.32 : 0.19)

      ellipseGlow(
        cx - rr * 0.34 + driftX * rr,
        cy - rr * 0.34 + driftY * rr,
        rr * 0.83,
        rr * 0.64,
        -0.6,
        [
          [0, H(hue - 8, sBase, isDark ? 82 : 91, 0.92)],
          [0.25, H(hue - 3, sBase, isDark ? 68 : 78, 0.74)],
          [0.62, H(hue + 7, Math.max(sBase - 5, 5), isDark ? 56 : 64, 0.3)],
          [1, H(hue + 12, Math.max(sBase - 10, 4), 60, 0)],
        ]
      )
      ellipseGlow(
        cx + rr * 0.42 - px * rr * 0.15,
        cy - rr * 0.02 + py * rr * 0.13,
        rr * 0.65,
        rr * 0.84,
        0.5,
        [
          [0, H(hue + 15, sBase, isDark ? 78 : 86, 0.84)],
          [0.32, H(hue + 7, sBase, isDark ? 62 : 72, 0.68)],
          [0.72, H(hue - 8, Math.max(sBase - 10, 4), 56, 0.18)],
          [1, H(hue, Math.max(sBase - 10, 4), 55, 0)],
        ]
      )
      ellipseGlow(
        cx - rr * 0.02 - px * rr * 0.13,
        cy + rr * 0.53 - py * rr * 0.14,
        rr * 0.82,
        rr * 0.48,
        -0.24,
        [
          [0, H(hue - 14, sBase, isDark ? 76 : 84, 0.75)],
          [0.38, H(hue - 4, sBase, isDark ? 60 : 70, 0.55)],
          [0.8, H(hue + 12, Math.max(sBase - 10, 4), 52, 0.14)],
          [1, H(hue, Math.max(sBase - 10, 4), 55, 0)],
        ]
      )

      // Bright liquid glass ribbons following the pointer.
      const sx = px * rr * (active ? 0.34 : 0.22)
      const sy = py * rr * (active ? 0.34 : 0.22)
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      ctx.lineCap = 'round'
      ctx.shadowColor = H(hue, sBase, 80, 0.68)
      ctx.shadowBlur = rr * 0.075

      let grad = ctx.createLinearGradient(
        cx - rr * 0.8 + sx,
        cy - rr * 0.55 + sy,
        cx + rr * 0.25 + sx,
        cy + rr * 0.5 + sy
      )
      grad.addColorStop(0, 'rgba(255,255,255,0)')
      grad.addColorStop(0.28, 'rgba(255,255,255,.82)')
      grad.addColorStop(0.62, H(hue - 8, sBase, 90, 0.72))
      grad.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.strokeStyle = grad
      ctx.lineWidth = rr * 0.105
      ctx.beginPath()
      ctx.moveTo(cx - rr * 0.88 + sx, cy - rr * 0.25 + sy)
      ctx.bezierCurveTo(
        cx - rr * 0.54 + sx,
        cy - rr * 0.95 + sy,
        cx - rr * 0.18 + sx,
        cy + rr * 0.75 + sy,
        cx + rr * 0.38 + sx,
        cy + rr * 0.42 + sy
      )
      ctx.stroke()

      grad = ctx.createLinearGradient(
        cx + rr * 0.15 - sx,
        cy - rr * 0.8 - sy,
        cx + rr * 0.8 - sx,
        cy + rr * 0.3 - sy
      )
      grad.addColorStop(0, 'rgba(255,255,255,0)')
      grad.addColorStop(0.5, 'rgba(255,255,255,.64)')
      grad.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.strokeStyle = grad
      ctx.lineWidth = rr * 0.065
      ctx.beginPath()
      ctx.moveTo(cx + rr * 0.02 - sx, cy - rr * 0.88 - sy)
      ctx.bezierCurveTo(
        cx + rr * 0.8 - sx,
        cy - rr * 0.75 - sy,
        cx + rr * 0.8 - sx,
        cy - rr * 0.22 - sy,
        cx + rr * 0.7 - sx,
        cy + rr * 0.25 - sy
      )
      ctx.stroke()
      ctx.restore()

      // Moving caustic light pools.
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      for (let i = 0; i < 4; i++) {
        const a = time * ((active ? 0.82 : 0.48) + i * 0.12) + i * 1.7 + px * 1.25
        const x = cx + Math.cos(a) * rr * (0.52 + Math.sin(time * 0.7 + i) * 0.07) + px * rr * 0.18
        const y = cy + Math.sin(a * 1.23) * rr * 0.52 + py * rr * 0.18
        const g = radial(x, y, 0, rr * 0.26, [
          [0, H(hue - 5 + i * 4, sBase, 94, 0.34)],
          [0.38, H(hue + 9, sBase, 76, 0.18)],
          [1, H(hue, sBase, 65, 0)],
        ])
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.ellipse(x, y, rr * 0.25, rr * 0.12, a, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()

      // Click-triggered energy shockwave burst.
      if (burst > 0) {
        ctx.save()
        ctx.globalCompositeOperation = 'screen'
        for (let k = 0; k < 3; k++) {
          const progress = clamp((now - burstAtRef.current - k * 115) / 900, 0, 1)
          if (progress <= 0 || progress >= 1) continue
          const waveR = rr * (0.12 + progress * 0.88)
          ctx.globalAlpha = (1 - progress) * 0.72
          ctx.beginPath()
          ctx.arc(cx + px * rr * 0.08, cy + py * rr * 0.08, waveR, 0, Math.PI * 2)
          ctx.strokeStyle = H(hue - 5 + k * 7, sBase, 88, 0.9)
          ctx.lineWidth = Math.max(2, rr * 0.018 * (1 - progress) + 1)
          ctx.shadowColor = H(hue, sBase, 78, 0.9)
          ctx.shadowBlur = rr * 0.09
          ctx.stroke()
        }
        ctx.restore()
      }

      // Glass rim refraction & specular edge.
      const edge = ctx.createRadialGradient(
        cx - rr * 0.25,
        cy - rr * 0.32,
        rr * 0.35,
        cx,
        cy,
        rr * 1.02
      )
      edge.addColorStop(0, 'rgba(255,255,255,0)')
      edge.addColorStop(0.73, 'rgba(255,255,255,.025)')
      edge.addColorStop(0.9, H(hue, sBase, 80, 0.18))
      edge.addColorStop(0.97, 'rgba(255,255,255,.52)')
      edge.addColorStop(1, 'rgba(255,255,255,.12)')
      ctx.fillStyle = edge
      ctx.fillRect(cx - rr, cy - rr, rr * 2, rr * 2)
      ctx.restore()

      // Restrained exterior halo & active ring.
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      const halo = ctx.createRadialGradient(cx, cy, rr * 0.94, cx, cy, rr * 1.15)
      halo.addColorStop(0, H(hue, sBase, 72, isDark ? 0.18 : 0.12))
      halo.addColorStop(0.5, H(hue, sBase, 76, 0.04))
      halo.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = halo
      ctx.beginPath()
      ctx.arc(cx, cy, rr * 1.15, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(cx, cy, rr, 0, Math.PI * 2)
      ctx.strokeStyle = isDark ? 'rgba(255,255,255,.45)' : 'rgba(255,255,255,.82)'
      ctx.lineWidth = Math.max(1, w * 0.004)
      ctx.stroke()
      if (active) {
        ctx.beginPath()
        ctx.arc(cx, cy, rr * 1.03, 0, Math.PI * 2)
        ctx.strokeStyle = H(hue, sBase, 76, 0.32)
        ctx.lineWidth = Math.max(2, w * 0.012)
        ctx.shadowColor = H(hue, sBase, 74, 0.72)
        ctx.shadowBlur = rr * 0.12
        ctx.stroke()
      }
      ctx.restore()

      if (!reducedMotion) {
        rafId = requestAnimationFrame(drawFrame)
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      const b = canvas.getBoundingClientRect()
      if (b.width <= 0 || b.height <= 0) return
      tx = clamp(((e.clientX - b.left) / b.width - 0.5) * 1.4, -1, 1)
      ty = clamp(((e.clientY - b.top) / b.height - 0.5) * 1.4, -1, 1)
    }
    const onPointerLeave = () => {
      tx = 0
      ty = 0
    }

    const ro = new ResizeObserver(resize)
    ro.observe(stage)
    resize()
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerleave', onPointerLeave, { passive: true })
    rafId = requestAnimationFrame(drawFrame)

    return () => {
      cancelAnimationFrame(rafId)
      observer.disconnect()
      ro.disconnect()
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerleave', onPointerLeave)
    }
  }, [])

  const handleClick = () => {
    setClickedActive((prev) => !prev)
    burstAtRef.current = performance.now()
  }

  return (
    <div
      ref={stageRef}
      style={{ width: size, height: size }}
      className={cn('relative shrink-0 select-none', className)}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={label}
        onClick={handleClick}
        className="block size-full cursor-pointer touch-none"
      />
    </div>
  )
}
