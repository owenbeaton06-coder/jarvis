// The JARVIS core: a single canvas rendered with requestAnimationFrame (no React renders per
// frame). Geometry, motion and colour are driven by the assistant state, the operating mode,
// real audio waveforms (mic while listening, voice while speaking) and live telemetry.
import { isLite } from '../lib/perf'
import { useEffect, useRef } from 'react'
import type { AnimationIntensity, AssistantState, OperatingMode } from '@shared/types'
import { levels } from '../audio/levels'

interface Props {
  state: AssistantState
  mode: OperatingMode
  cpu: number | null
  mem: number | null
  battery: number | null
  micOn: boolean
  /** Speech is being generated (the JARVIS voice engine) but not yet playing. */
  generating?: boolean
  wakeFlash: number
  intensity: AnimationIntensity
  reduceMotion: boolean
  onClick?: () => void
  /** Draw the CPU / memory / battery gauges (default true). */
  gauges?: boolean
}

type RGB = [number, number, number]
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
const rgba = (c: RGB, a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`

const AMBER: RGB = [255, 181, 71]
const RED: RGB = [255, 77, 94]
const ICE: RGB = [190, 240, 255]
const BLUE: RGB = [110, 160, 255]

interface Particle {
  a: number // angle
  r: number // radius (fraction of R)
  v: number // angular velocity
  dr: number // radial drift
  size: number
  life: number
}

function cssRGB(name: string, fallback: RGB): RGB {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const parts = v.split(',').map((x) => Number(x.trim()))
  return parts.length === 3 && parts.every((n) => !Number.isNaN(n)) ? (parts as RGB) : fallback
}

export function Core(p: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const props = useRef(p)
  props.current = p

  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d', { alpha: true })!
    let raf = 0
    let w = 0
    let h = 0
    const resize = () => {
      const r = canvas.getBoundingClientRect()
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      w = r.width
      h = r.height
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()

    // smoothed animation parameters
    const a = { speed: 0.2, energy: 0.3, proc: 0, exec: 0, err: 0, listen: 0, speak: 0, audio: 0, flash: 0, cpu: 0, mem: 0, bat: 0 }
    let color: RGB = cssRGB('--mode-rgb', [63, 230, 255])
    let colorCheck = 0
    const rot = [0, 0, 0, 0, 0]
    const wave = new Float32Array(128)
    let particles: Particle[] = []
    const spawn = (): Particle => ({ a: Math.random() * Math.PI * 2, r: 0.18 + Math.random() * 0.75, v: (Math.random() - 0.5) * 0.25, dr: (Math.random() - 0.5) * 0.02, size: 0.6 + Math.random() * 1.6, life: Math.random() })
    let last = performance.now()
    let frameSkip = false

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const P = props.current
      // Low intensity (and lighter animations) render at ~30 fps.
      if (P.intensity === 'low' || isLite()) {
        frameSkip = !frameSkip
        if (frameSkip) return
      }
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const motion = P.reduceMotion ? 0.3 : 1
      const nParticles = P.reduceMotion || isLite() ? 0 : P.intensity === 'high' ? 180 : P.intensity === 'medium' ? 90 : 0
      if (particles.length < nParticles) particles.push(...Array.from({ length: nParticles - particles.length }, spawn))
      else if (particles.length > nParticles) particles = particles.slice(0, nParticles)

      if (now - colorCheck > 500) {
        colorCheck = now
        color = cssRGB('--mode-rgb', color)
      }

      const st = P.state
      const k = 1 - Math.pow(0.015, dt)
      a.speed = lerp(a.speed, st === 'processing' ? 1.8 : st === 'executing' ? 1.3 : st === 'listening' ? 0.55 : st === 'speaking' ? 0.7 : 0.16, k)
      a.energy = lerp(a.energy, st === 'idle' ? (P.micOn ? 0.42 : 0.3) : st === 'error' ? 0.6 : 0.9, k)
      a.proc = lerp(a.proc, st === 'processing' ? 1 : 0, k)
      a.exec = lerp(a.exec, st === 'executing' ? 1 : 0, k)
      a.err = lerp(a.err, st === 'error' ? 1 : 0, 1 - Math.pow(0.002, dt))
      a.listen = lerp(a.listen, st === 'listening' ? 1 : 0, k)
      a.speak = lerp(a.speak, st === 'speaking' ? 1 : P.generating ? 0.55 : 0, k)
      // While speech is being generated, a soft synthetic shimmer (clearly lower than real playback).
      const live = st === 'speaking' ? levels.tts : P.generating && st !== 'listening' ? 0.12 + Math.sin(now / 140) * 0.05 : st === 'listening' ? levels.mic : P.micOn ? levels.mic * 0.3 : 0
      a.audio = lerp(a.audio, live, 1 - Math.pow(0.0004, dt))
      a.flash = Math.max(0, 1 - (Date.now() - P.wakeFlash) / 900)
      a.cpu = lerp(a.cpu, (P.cpu ?? 0) / 100, k * 0.4)
      a.mem = lerp(a.mem, (P.mem ?? 0) / 100, k * 0.4)
      a.bat = lerp(a.bat, (P.battery ?? 0) / 100, k * 0.4)
      const srcWave = st === 'speaking' ? levels.ttsWave : levels.micWave
      for (let i = 0; i < 128; i++) wave[i] = lerp(wave[i], (st === 'speaking' || st === 'listening' ? srcWave[i] : 0) * 1, 0.35)
      for (let i = 0; i < rot.length; i++) rot[i] += dt * a.speed * motion * [0.25, -0.42, 0.9, -1.6, 0.12][i]

      // state colour: mode tint → processing ice-blue → executing amber → error red
      let c = mix(color, P.mode === 'intelligence' ? BLUE : ICE, a.proc * 0.45)
      c = mix(c, AMBER, a.exec)
      c = mix(c, RED, a.err)
      const glitch = a.err > 0.3 && Math.random() < 0.08 ? (Math.random() - 0.5) * 6 : 0

      const cx = w / 2 + glitch
      const cy = h / 2
      const R = Math.min(w, h) * 0.4
      const breathe = P.reduceMotion ? 0.5 : Math.sin(now / 1500) * 0.5 + 0.5
      ctx.clearRect(0, 0, w, h)
      ctx.lineCap = 'round'

      // ambient halo
      const halo = ctx.createRadialGradient(cx, cy, R * 0.05, cx, cy, R * 1.3)
      halo.addColorStop(0, rgba(c, 0.16 + a.energy * 0.12 + a.audio * 0.25 + a.flash * 0.35))
      halo.addColorStop(0.5, rgba(c, 0.04 + a.energy * 0.04))
      halo.addColorStop(1, rgba(c, 0))
      ctx.fillStyle = halo
      ctx.fillRect(0, 0, w, h)

      ctx.save()
      ctx.translate(cx, cy)

      // 1. outer bezel ticks
      ctx.save()
      ctx.rotate(rot[0])
      const ticks = P.intensity === 'low' ? 120 : 240
      for (let i = 0; i < ticks; i++) {
        const ang = (i / ticks) * Math.PI * 2
        const major = i % (ticks / 24) === 0
        const r0 = R * (major ? 0.95 : 0.975)
        ctx.strokeStyle = rgba(c, major ? 0.75 : 0.18)
        ctx.lineWidth = major ? 1.5 : 0.8
        ctx.beginPath()
        ctx.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0)
        ctx.lineTo(Math.cos(ang) * R, Math.sin(ang) * R)
        ctx.stroke()
      }
      // orbiting markers
      for (let i = 0; i < 3; i++) {
        const ang = (i / 3) * Math.PI * 2
        ctx.fillStyle = rgba(c, 0.9)
        ctx.beginPath()
        ctx.moveTo(Math.cos(ang) * R * 1.015, Math.sin(ang) * R * 1.015)
        ctx.lineTo(Math.cos(ang + 0.025) * R * 1.05, Math.sin(ang + 0.025) * R * 1.05)
        ctx.lineTo(Math.cos(ang - 0.025) * R * 1.05, Math.sin(ang - 0.025) * R * 1.05)
        ctx.fill()
      }
      ctx.restore()

      // 2. telemetry arcs (real CPU, memory, battery)
      const gauge = (start: number, span: number, v: number, label: string, raw: number | null, warnHigh = true) => {
        const r = R * 0.905
        ctx.lineWidth = R * 0.012
        ctx.strokeStyle = rgba(c, 0.1)
        ctx.beginPath()
        ctx.arc(0, 0, r, start, start + span)
        ctx.stroke()
        const bad = warnHigh ? v > 0.85 : v < 0.2
        const warn = warnHigh ? v > 0.7 : v < 0.35
        ctx.strokeStyle = raw === null ? rgba(c, 0.15) : bad ? rgba(RED, 0.9) : warn ? rgba(AMBER, 0.85) : rgba(c, 0.85)
        ctx.beginPath()
        ctx.arc(0, 0, r, start, start + span * Math.max(0.003, raw === null ? 0 : v))
        ctx.stroke()
        const mid = start + span / 2
        ctx.fillStyle = rgba(c, 0.7)
        ctx.font = `500 ${Math.max(8.5, R * 0.03)}px Orbitron`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(`${label} ${raw === null ? '—' : Math.round(raw) + '%'}`, Math.cos(mid) * R * 1.1, Math.sin(mid) * R * 1.1)
      }
      // System gauges only where there is a system to show (the Mac app, not the website).
      if (P.gauges !== false) {
        gauge(Math.PI * 0.6, Math.PI * 0.42, a.cpu, 'CPU', P.cpu)
        gauge(Math.PI * -0.02, Math.PI * 0.42, a.mem, 'MEM', P.mem)
        gauge(Math.PI * 1.29, Math.PI * 0.42, a.bat, 'PWR', P.battery, false)
      }

      // 3. rotating geometry: dodecagon + inscribed hexagram
      ctx.save()
      ctx.rotate(rot[1])
      ctx.strokeStyle = rgba(c, 0.22 + a.energy * 0.15)
      ctx.lineWidth = 1
      ctx.setLineDash([R * 0.02, R * 0.03])
      ctx.beginPath()
      for (let i = 0; i <= 12; i++) {
        const ang = (i / 12) * Math.PI * 2
        const x = Math.cos(ang) * R * 0.83
        const y = Math.sin(ang) * R * 0.83
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()
      ctx.setLineDash([])
      ctx.restore()

      // 4. segmented ring with brightness sweep
      ctx.save()
      ctx.rotate(rot[2] * 0.3)
      const segs = 24
      for (let i = 0; i < segs; i++) {
        const s0 = (i / segs) * Math.PI * 2
        const sweep = (Math.sin(now / (500 - a.proc * 300) - i * 0.5) + 1) / 2
        ctx.strokeStyle = rgba(c, 0.2 + a.energy * 0.3 + sweep * (0.15 + a.proc * 0.45))
        ctx.lineWidth = R * 0.03
        ctx.beginPath()
        ctx.arc(0, 0, R * 0.76, s0 + 0.03, s0 + (Math.PI * 2) / segs - 0.03)
        ctx.stroke()
      }
      ctx.restore()

      // 5. processing: scanning arcs and a sweep beam; executing: amber chevrons
      if (a.proc > 0.02 || a.exec > 0.02) {
        ctx.save()
        const amt = Math.max(a.proc, a.exec)
        for (let j = 0; j < 3; j++) {
          ctx.save()
          ctx.rotate(rot[3] * (j % 2 ? -1.2 : 1) + j * 2.1)
          ctx.strokeStyle = rgba(c, 0.7 * amt)
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.arc(0, 0, R * (0.66 - j * 0.045), 0, Math.PI * (0.3 + j * 0.15))
          ctx.stroke()
          ctx.restore()
        }
        if (a.proc > 0.02) {
          const beam = ctx.createConicGradient(rot[3] * 1.5, 0, 0)
          beam.addColorStop(0, rgba(c, 0.22 * a.proc))
          beam.addColorStop(0.08, rgba(c, 0))
          beam.addColorStop(1, rgba(c, 0))
          ctx.fillStyle = beam
          ctx.beginPath()
          ctx.arc(0, 0, R * 0.74, 0, Math.PI * 2)
          ctx.fill()
        }
        if (a.exec > 0.02) {
          for (let i = 0; i < 6; i++) {
            const ang = (i / 6) * Math.PI * 2 + rot[2]
            const r0 = R * (0.52 + ((now / 900 + i / 6) % 1) * 0.18)
            ctx.strokeStyle = rgba(AMBER, 0.8 * a.exec * (1 - ((now / 900 + i / 6) % 1)))
            ctx.lineWidth = 2
            ctx.beginPath()
            ctx.moveTo(Math.cos(ang - 0.08) * r0, Math.sin(ang - 0.08) * r0)
            ctx.lineTo(Math.cos(ang) * (r0 + R * 0.03), Math.sin(ang) * (r0 + R * 0.03))
            ctx.lineTo(Math.cos(ang + 0.08) * r0, Math.sin(ang + 0.08) * r0)
            ctx.stroke()
          }
        }
        ctx.restore()
      }

      // 6. particles (additive)
      if (particles.length) {
        ctx.globalCompositeOperation = 'lighter'
        for (const pt of particles) {
          const inward = a.proc * 0.12 - a.exec * 0.18 - a.speak * 0.05 * a.audio
          pt.a += pt.v * dt * (0.4 + a.speed) * motion
          pt.r += (pt.dr - inward) * dt * motion
          pt.life += dt * 0.15
          if (pt.r < 0.16 || pt.r > 0.98 || pt.life > 1) Object.assign(pt, spawn(), { life: 0, r: a.exec > 0.3 ? 0.2 : 0.3 + Math.random() * 0.65 })
          const fade = Math.sin(pt.life * Math.PI)
          ctx.fillStyle = rgba(c, (0.25 + a.energy * 0.45 + a.audio * 0.3) * fade)
          ctx.beginPath()
          ctx.arc(Math.cos(pt.a) * R * pt.r, Math.sin(pt.a) * R * pt.r, pt.size * (1 + a.audio), 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.globalCompositeOperation = 'source-over'
      }

      // 7. waveform ring: the real input/output waveform wrapped around the core
      const wr = R * 0.5
      const amp = R * (0.05 + a.audio * 0.22) * (0.3 + a.listen * 0.7 + a.speak * 0.9)
      ctx.lineWidth = 1.6
      for (let pass = 0; pass < 2; pass++) {
        ctx.strokeStyle = rgba(c, pass === 0 ? 0.25 + a.audio * 0.4 : 0.6 + a.audio * 0.4)
        ctx.beginPath()
        for (let i = 0; i <= 128; i++) {
          const idx = i % 128
          const ang = (i / 128) * Math.PI * 2 - Math.PI / 2 + rot[4]
          const idle = Math.sin(now / 700 + i * 0.35) * 0.015 * a.energy
          const rr = wr + (wave[idx] * amp * (pass === 0 ? 1.6 : 1) + idle * R)
          const x = Math.cos(ang) * rr
          const y = Math.sin(ang) * rr
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.stroke()
      }

      // 8. inner housing + core
      ctx.save()
      ctx.rotate(-rot[0] * 1.5)
      ctx.strokeStyle = rgba(c, 0.55 + a.energy * 0.3)
      ctx.lineWidth = 2
      ctx.beginPath()
      const tri = R * 0.3
      for (let i = 0; i < 3; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI * 2) / 3
        if (i === 0) ctx.moveTo(Math.cos(ang) * tri, Math.sin(ang) * tri)
        else ctx.lineTo(Math.cos(ang) * tri, Math.sin(ang) * tri)
      }
      ctx.closePath()
      ctx.stroke()
      ctx.restore()
      ctx.strokeStyle = rgba(c, 0.65)
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.arc(0, 0, R * 0.36, 0, Math.PI * 2)
      ctx.stroke()

      const coreR = R * (0.13 + a.audio * 0.05 + breathe * 0.012 * a.energy + a.flash * 0.04 + a.proc * 0.01 * Math.sin(now / 90))
      const core = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 2.4)
      core.addColorStop(0, `rgba(255,255,255,${0.7 + a.energy * 0.3})`)
      core.addColorStop(0.22, rgba(c, 0.95))
      core.addColorStop(0.55, rgba(c, 0.28))
      core.addColorStop(1, rgba(c, 0))
      ctx.fillStyle = core
      ctx.beginPath()
      ctx.arc(0, 0, coreR * 2.4, 0, Math.PI * 2)
      ctx.fill()

      // error glyph
      if (a.err > 0.05) {
        ctx.fillStyle = `rgba(20,4,6,${0.75 * a.err})`
        ctx.beginPath()
        ctx.arc(0, 0, R * 0.12, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = rgba(RED, a.err)
        ctx.font = `700 ${R * 0.14}px Orbitron`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('!', 0, R * 0.005)
      }

      // wake shockwave
      if (a.flash > 0) {
        ctx.strokeStyle = `rgba(255,255,255,${a.flash * 0.6})`
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(0, 0, R * (0.38 + (1 - a.flash) * 0.62), 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.restore()
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  return <canvas ref={ref} onClick={p.onClick} className="block h-full w-full cursor-pointer" title="Click to talk · click while speaking to interrupt" />
}
