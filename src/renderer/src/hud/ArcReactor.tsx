// The centrepiece: a canvas-rendered arc reactor whose geometry, speed and colour are driven
// by the assistant state and live audio levels (mic while listening, voice while speaking).
// It also carries real system telemetry on its rim (CPU and memory arcs).
import { useEffect, useRef } from 'react'
import type { AssistantState } from '@shared/types'
import { levels } from '../audio/levels'

interface Props {
  state: AssistantState
  cpu: number | null // 0..100
  mem: number | null // 0..100
  micOn: boolean
  wakeFlash: number
  reduceMotion: boolean
  onClick?: () => void
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export function ArcReactor(p: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const props = useRef(p)
  props.current = p

  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    let raf = 0
    let w = 0
    let h = 0
    const ro = new ResizeObserver(() => {
      const r = canvas.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      w = r.width
      h = r.height
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    })
    ro.observe(canvas)

    // animated parameters (smoothed toward targets every frame)
    const a = { speed: 0.2, energy: 0.3, hueMix: 0, spin: 0, audio: 0, flash: 0, cpu: 0, mem: 0 }
    const bars = new Float32Array(96)
    let t0 = performance.now()
    let rot = 0
    let rot2 = 0
    let rot3 = 0

    const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim() || '63,230,255'

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - t0) / 1000)
      t0 = now
      const { state, cpu, mem, micOn, wakeFlash, reduceMotion } = props.current
      const motion = reduceMotion ? 0.25 : 1
      const target =
        state === 'listening'
          ? { speed: 0.55, energy: 0.85, hueMix: 0, spin: 0 }
          : state === 'processing'
            ? { speed: 2.4, energy: 0.7, hueMix: 1, spin: 1 }
            : state === 'speaking'
              ? { speed: 0.8, energy: 1, hueMix: 0.15, spin: 0.2 }
              : { speed: 0.18, energy: micOn ? 0.42 : 0.28, hueMix: 0, spin: 0 }
      const k = 1 - Math.pow(0.02, dt)
      a.speed = lerp(a.speed, target.speed, k)
      a.energy = lerp(a.energy, target.energy, k)
      a.hueMix = lerp(a.hueMix, target.hueMix, k)
      a.spin = lerp(a.spin, target.spin, k)
      const live = state === 'speaking' ? levels.tts : state === 'listening' ? levels.mic : micOn ? levels.mic * 0.35 : 0
      a.audio = lerp(a.audio, live, 1 - Math.pow(0.0005, dt))
      a.flash = Math.max(0, 1 - (Date.now() - wakeFlash) / 900)
      a.cpu = lerp(a.cpu, (cpu ?? 0) / 100, k * 0.5)
      a.mem = lerp(a.mem, (mem ?? 0) / 100, k * 0.5)
      rot += dt * a.speed * 0.35 * motion
      rot2 -= dt * a.speed * 0.6 * motion
      rot3 += dt * (0.5 + a.spin * 5) * motion

      const rgb = accent()
      const amber = '255,181,71'
      const col = (alpha: number, mix = a.hueMix) => (mix > 0.5 ? `rgba(${amber},${alpha})` : `rgba(${rgb},${alpha})`)
      const cx = w / 2
      const cy = h / 2
      const R = Math.min(w, h) * 0.42
      const breathe = reduceMotion ? 0 : Math.sin(now / 1400) * 0.5 + 0.5

      ctx.clearRect(0, 0, w, h)
      ctx.lineCap = 'round'

      // ambient glow
      const g = ctx.createRadialGradient(cx, cy, R * 0.05, cx, cy, R * 1.25)
      g.addColorStop(0, col(0.16 + a.energy * 0.14 + a.audio * 0.25 + a.flash * 0.3, 0))
      g.addColorStop(0.45, col(0.05 + a.energy * 0.04, 0))
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)

      // 1. outer tick ring
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(rot)
      for (let i = 0; i < 180; i++) {
        const ang = (i / 180) * Math.PI * 2
        const major = i % 15 === 0
        const r1 = R * (major ? 0.955 : 0.975)
        ctx.strokeStyle = col(major ? 0.7 : 0.22, 0)
        ctx.lineWidth = major ? 1.6 : 1
        ctx.beginPath()
        ctx.moveTo(Math.cos(ang) * r1, Math.sin(ang) * r1)
        ctx.lineTo(Math.cos(ang) * R, Math.sin(ang) * R)
        ctx.stroke()
      }
      ctx.restore()

      // 2. telemetry arcs (real CPU left, memory right)
      const gauge = (start: number, span: number, v: number, label: string, value: number | null) => {
        const r = R * 0.9
        ctx.lineWidth = 3
        ctx.strokeStyle = col(0.12, 0)
        ctx.beginPath()
        ctx.arc(cx, cy, r, start, start + span)
        ctx.stroke()
        const warn = v > 0.85
        ctx.strokeStyle = warn ? 'rgba(255,77,94,0.9)' : v > 0.7 ? `rgba(${amber},0.85)` : col(0.85, 0)
        ctx.shadowColor = ctx.strokeStyle
        ctx.shadowBlur = 8
        ctx.beginPath()
        ctx.arc(cx, cy, r, start, start + span * Math.max(0.002, v))
        ctx.stroke()
        ctx.shadowBlur = 0
        const mid = start + span / 2
        ctx.fillStyle = col(0.75, 0)
        ctx.font = `500 ${Math.max(9, R * 0.034)}px Orbitron`
        ctx.textAlign = 'center'
        ctx.fillText(`${label} ${value === null ? "--" : Math.round(value)}%`, cx + Math.cos(mid) * R * 1.12, cy + Math.sin(mid) * R * 1.12 + 4)
      }
      gauge(Math.PI * 0.62, Math.PI * 0.5, a.cpu, 'CPU', cpu)
      gauge(-Math.PI * 0.12, Math.PI * 0.5, a.mem, 'MEM', mem)

      // 3. segmented ring
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(rot2)
      const segs = 8
      for (let i = 0; i < segs; i++) {
        const s = (i / segs) * Math.PI * 2
        ctx.strokeStyle = col(0.35 + a.energy * 0.35)
        ctx.lineWidth = R * 0.028
        ctx.beginPath()
        ctx.arc(0, 0, R * 0.78, s + 0.08, s + (Math.PI * 2) / segs - 0.08)
        ctx.stroke()
      }
      // inner dashed ring
      ctx.setLineDash([2, 7])
      ctx.lineWidth = 1
      ctx.strokeStyle = col(0.35)
      ctx.beginPath()
      ctx.arc(0, 0, R * 0.71, 0, Math.PI * 2)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.restore()

      // 4. processing spinners
      if (a.spin > 0.02) {
        ctx.save()
        ctx.translate(cx, cy)
        for (let j = 0; j < 3; j++) {
          ctx.rotate(rot3 * (j % 2 ? -1.3 : 1) + j)
          ctx.strokeStyle = `rgba(${amber},${0.65 * a.spin})`
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.arc(0, 0, R * (0.64 - j * 0.05), 0, Math.PI * (0.35 + j * 0.12))
          ctx.stroke()
        }
        ctx.restore()
      }

      // 5. audio-reactive radial bars
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(-rot * 0.5)
      for (let i = 0; i < bars.length; i++) {
        const n = Math.sin(now / 180 + i * 0.9) * 0.5 + Math.sin(now / 97 + i * 2.3) * 0.5
        const targetLen = 0.04 + a.audio * (0.55 + 0.45 * n) + breathe * 0.03 * a.energy
        bars[i] = lerp(bars[i], targetLen, 0.35)
        const ang = (i / bars.length) * Math.PI * 2
        const r0 = R * 0.42
        const r1 = r0 + R * 0.2 * bars[i]
        ctx.strokeStyle = col(0.35 + a.audio * 0.6)
        ctx.lineWidth = Math.max(1.2, R * 0.009)
        ctx.beginPath()
        ctx.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0)
        ctx.lineTo(Math.cos(ang) * r1, Math.sin(ang) * r1)
        ctx.stroke()
      }
      ctx.restore()

      // 6. core: triangle housing + glowing centre
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(-rot * 0.25)
      const tri = R * 0.33
      ctx.strokeStyle = col(0.5 + a.energy * 0.3)
      ctx.lineWidth = 2
      ctx.beginPath()
      for (let i = 0; i < 3; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI * 2) / 3
        const x = Math.cos(ang) * tri
        const y = Math.sin(ang) * tri
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
      ctx.stroke()
      ctx.restore()

      ctx.strokeStyle = col(0.7)
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(cx, cy, R * 0.38, 0, Math.PI * 2)
      ctx.stroke()

      const coreR = R * (0.15 + a.audio * 0.04 + breathe * 0.012 * a.energy + a.flash * 0.03)
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 2.2)
      core.addColorStop(0, `rgba(255,255,255,${0.75 + a.energy * 0.25})`)
      core.addColorStop(0.25, col(0.9))
      core.addColorStop(0.6, col(0.25))
      core.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = core
      ctx.beginPath()
      ctx.arc(cx, cy, coreR * 2.2, 0, Math.PI * 2)
      ctx.fill()

      // wake flash shockwave
      if (a.flash > 0) {
        ctx.strokeStyle = `rgba(255,255,255,${a.flash * 0.6})`
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(cx, cy, R * (0.4 + (1 - a.flash) * 0.6), 0, Math.PI * 2)
        ctx.stroke()
      }

      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  return <canvas ref={ref} onClick={p.onClick} className="h-full w-full cursor-pointer" title="Click to talk" />
}
