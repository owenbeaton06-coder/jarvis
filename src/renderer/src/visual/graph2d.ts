// 2D mathematical canvas: function graphs (safe expressions), the quadratic with its features, and
// projectile motion over time. Pan by dragging, zoom with the wheel; draws only when something changes.
import { compile } from '@shared/visual/expr'
import { projectile, quadratic } from '@shared/visual/physics'
import type { VisualDoc, VisualState } from '@shared/visual/doc'

interface View {
  x0: number
  x1: number
  y0: number
  y1: number
}
const ACCENT = '#3fe6ff'

export class Graph2D {
  private ctx: CanvasRenderingContext2D
  private view: View
  private home: View
  private raf = 0
  private last = 0
  private t = 0
  private dirty = true
  private ro: ResizeObserver
  private fns: { id: string; color: string; f: (v: Record<string, number>) => number }[] = []
  private state!: VisualState
  onPick: (id: string | null) => void = () => undefined

  constructor(private canvas: HTMLCanvasElement, private doc: VisualDoc, state: VisualState) {
    this.ctx = canvas.getContext('2d')!
    this.state = state
    if (doc.spec?.format === 'graph') {
      const vars = ['x', ...doc.params.map((p) => p.id)]
      this.fns = doc.spec.functions.map((f) => ({ id: f.id, color: f.color, f: compile(f.expr, vars) }))
    }
    this.home = this.fit()
    this.view = { ...this.home }
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(canvas.parentElement!)
    this.resize()
    this.bind()
    this.loop(performance.now())
  }

  /** A sensible window for the current content. */
  private fit(): View {
    const p = this.state.params
    if (this.doc.template === 'quadratic') {
      const h = p.h
      const k = p.k
      return { x0: h - 8, x1: h + 8, y0: Math.min(-6, k - 6), y1: Math.max(6, k + 6) }
    }
    if (this.doc.template === 'projectile') {
      const r = projectile(p.speed, p.angle, p.gravity, p.height)
      const span = Math.max(r.range, r.maxHeight * 1.6, 5) * 1.12
      return { x0: -span * 0.04, x1: span, y0: -span * 0.06, y1: span * 0.62 }
    }
    const spec = this.doc.spec?.format === 'graph' ? this.doc.spec : null
    const x0 = spec?.x.min ?? -10
    const x1 = spec?.x.max ?? 10
    if (spec?.y) return { x0, x1, y0: spec.y.min, y1: spec.y.max }
    // Auto y-range from samples, ignoring extreme outliers.
    const ys: number[] = []
    for (let i = 0; i <= 200; i++) for (const f of this.fns) ys.push(f.f({ ...p, x: x0 + ((x1 - x0) * i) / 200 }))
    const ok = ys.filter(Number.isFinite).sort((a, b) => a - b)
    const lo = ok[Math.floor(ok.length * 0.02)] ?? -10
    const hi = ok[Math.ceil(ok.length * 0.98) - 1] ?? 10
    const pad = Math.max(1, (hi - lo) * 0.12)
    return { x0, x1, y0: lo - pad, y1: hi + pad }
  }

  setState(s: VisualState, prev: VisualState | null): void {
    const paramsChanged = prev && JSON.stringify(prev.params) !== JSON.stringify(s.params)
    this.state = s
    if (s.seek && s.seek.nonce !== prev?.seek?.nonce) this.t = s.seek.t
    if (paramsChanged && this.doc.template === 'projectile') {
      this.home = this.fit()
      this.view = { ...this.home }
    }
    if (s.camera && s.camera.nonce !== prev?.camera?.nonce) {
      const a = s.camera.action
      const zoom = (k: number) => {
        const cx = (this.view.x0 + this.view.x1) / 2
        const cy = (this.view.y0 + this.view.y1) / 2
        this.view = { x0: cx + (this.view.x0 - cx) * k, x1: cx + (this.view.x1 - cx) * k, y0: cy + (this.view.y0 - cy) * k, y1: cy + (this.view.y1 - cy) * k }
      }
      if (a === 'zoom-in' || a === 'close') zoom(0.6)
      else if (a === 'zoom-out' || a === 'wide') zoom(1.6)
      else if (a === 'reset' || a === 'front') this.view = { ...(this.home = this.fit()) }
    }
    this.dirty = true
  }

  get time(): number {
    return this.t
  }
  restartTime(): void {
    this.t = 0
    this.dirty = true
  }

  private resize(): void {
    const r = this.canvas.parentElement!.getBoundingClientRect()
    const dpr = Math.min(2, window.devicePixelRatio)
    this.canvas.width = Math.max(1, r.width * dpr)
    this.canvas.height = Math.max(1, r.height * dpr)
    this.canvas.style.width = `${r.width}px`
    this.canvas.style.height = `${r.height}px`
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.dirty = true
  }

  private get w() {
    return this.canvas.width / Math.min(2, window.devicePixelRatio)
  }
  private get h() {
    return this.canvas.height / Math.min(2, window.devicePixelRatio)
  }
  private sx = (x: number) => ((x - this.view.x0) / (this.view.x1 - this.view.x0)) * this.w
  private sy = (y: number) => this.h - ((y - this.view.y0) / (this.view.y1 - this.view.y0)) * this.h
  private wx = (px: number) => this.view.x0 + (px / this.w) * (this.view.x1 - this.view.x0)
  private wy = (py: number) => this.view.y0 + ((this.h - py) / this.h) * (this.view.y1 - this.view.y0)

  private bind(): void {
    let drag: { x: number; y: number; v: View; moved: boolean } | null = null
    this.canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.offsetX, y: e.offsetY, v: { ...this.view }, moved: false }
      this.canvas.setPointerCapture(e.pointerId)
    })
    this.canvas.addEventListener('pointermove', (e) => {
      if (!drag) return
      const dx = ((e.offsetX - drag.x) / this.w) * (drag.v.x1 - drag.v.x0)
      const dy = ((e.offsetY - drag.y) / this.h) * (drag.v.y1 - drag.v.y0)
      if (Math.abs(e.offsetX - drag.x) + Math.abs(e.offsetY - drag.y) > 4) drag.moved = true
      this.view = { x0: drag.v.x0 - dx, x1: drag.v.x1 - dx, y0: drag.v.y0 + dy, y1: drag.v.y1 + dy }
      this.dirty = true
    })
    this.canvas.addEventListener('pointerup', (e) => {
      if (drag && !drag.moved) this.onPick(this.pick(e.offsetX, e.offsetY))
      drag = null
    })
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        const k = Math.exp(e.deltaY * 0.0015)
        const cx = this.wx(e.offsetX)
        const cy = this.wy(e.offsetY)
        this.view = { x0: cx + (this.view.x0 - cx) * k, x1: cx + (this.view.x1 - cx) * k, y0: cy + (this.view.y0 - cy) * k, y1: cy + (this.view.y1 - cy) * k }
        this.dirty = true
      },
      { passive: false }
    )
  }

  /** Nearest curve or feature to a click (within 12 px). */
  private pick(px: number, py: number): string | null {
    const p = this.state.params
    const x = this.wx(px)
    const near = (wx: number, wy: number) => Math.hypot(this.sx(wx) - px, this.sy(wy) - py) < 12
    if (this.doc.template === 'quadratic') {
      const q = quadratic(p.a, p.h, p.k)
      if (!q.degenerate) {
        if (near(p.h, p.k)) return 'vertex'
        if (q.roots.some((r) => near(r, 0))) return 'roots'
        if (near(0, q.yIntercept)) return 'y-intercept'
        if (near(q.focus!.x, q.focus!.y)) return 'focus'
        if (Math.abs(this.sx(p.h) - px) < 6) return 'axis'
      }
      return near(x, p.a * (x - p.h) ** 2 + p.k) ? 'parabola' : null
    }
    if (this.doc.template === 'projectile') {
      const r = projectile(p.speed, p.angle, p.gravity, p.height)
      if (near(r.vx * (r.vy / p.gravity), r.maxHeight)) return 'apex'
      if (near(r.range, 0)) return 'landing'
      const t = x / r.vx
      return t >= 0 && t <= r.flightTime && near(x, r.at(t).y) ? 'trajectory' : null
    }
    for (const f of this.fns) if (near(x, f.f({ ...p, x }))) return f.id
    return null
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop)
    const dt = Math.min(0.1, (now - this.last) / 1000)
    this.last = now
    const animated = this.doc.template === 'projectile' && this.state.playing
    if (animated) {
      const T = projectile(this.state.params.speed, this.state.params.angle, this.state.params.gravity, this.state.params.height).flightTime
      this.t += dt * this.state.speed
      if (this.t > T + 1) this.t = 0 // land, pause a moment, fly again
    }
    if (!animated && !this.dirty) return
    this.draw()
    this.dirty = false
  }

  private lit = (id: string) => this.state.selected === id || this.state.highlighted.includes(id)
  private hidden = (id: string) => this.state.hidden.includes(id)

  private draw(): void {
    const c = this.ctx
    const { w, h } = this
    c.clearRect(0, 0, w, h)
    this.grid()
    const p = this.state.params
    if (this.doc.template === 'quadratic') this.drawQuadratic(p)
    else if (this.doc.template === 'projectile') this.drawProjectile(p)
    else for (const f of this.fns) if (!this.hidden(f.id)) this.curve((x) => f.f({ ...p, x }), f.color, this.lit(f.id) ? 3.5 : 2)
  }

  private grid(): void {
    const c = this.ctx
    const step = (span: number) => {
      const raw = span / 10
      const pow = 10 ** Math.floor(Math.log10(raw))
      return [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw)!
    }
    const sxStep = step(this.view.x1 - this.view.x0)
    const syStep = step(this.view.y1 - this.view.y0)
    c.font = '11px JetBrains Mono, monospace'
    c.lineWidth = 1
    for (let x = Math.ceil(this.view.x0 / sxStep) * sxStep; x <= this.view.x1; x += sxStep) {
      c.strokeStyle = Math.abs(x) < sxStep / 2 ? 'rgba(213,245,255,0.55)' : 'rgba(63,230,255,0.08)'
      c.beginPath()
      c.moveTo(this.sx(x), 0)
      c.lineTo(this.sx(x), this.h)
      c.stroke()
      c.fillStyle = 'rgba(111,151,166,0.9)'
      c.fillText(String(+x.toPrecision(6)), this.sx(x) + 3, Math.min(this.h - 4, Math.max(12, this.sy(0) + 13)))
    }
    for (let y = Math.ceil(this.view.y0 / syStep) * syStep; y <= this.view.y1; y += syStep) {
      c.strokeStyle = Math.abs(y) < syStep / 2 ? 'rgba(213,245,255,0.55)' : 'rgba(63,230,255,0.08)'
      c.beginPath()
      c.moveTo(0, this.sy(y))
      c.lineTo(this.w, this.sy(y))
      c.stroke()
      if (Math.abs(y) > syStep / 2) c.fillText(String(+y.toPrecision(6)), Math.min(this.w - 40, Math.max(4, this.sx(0) + 4)), this.sy(y) - 3)
    }
  }

  private curve(f: (x: number) => number, color: string, width: number, x0 = this.view.x0, x1 = this.view.x1): void {
    const c = this.ctx
    c.strokeStyle = color
    c.lineWidth = width
    c.beginPath()
    let pen = false
    const n = Math.ceil(this.w * 1.5)
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n
      const y = f(x)
      // Break the line at undefined points and vertical asymptotes.
      if (!Number.isFinite(y) || Math.abs(this.sy(y)) > this.h * 20) {
        pen = false
        continue
      }
      if (pen) c.lineTo(this.sx(x), this.sy(y))
      else c.moveTo(this.sx(x), this.sy(y))
      pen = true
    }
    c.stroke()
  }

  private dot(x: number, y: number, color: string, label: string, lit: boolean, below = false): void {
    const c = this.ctx
    c.fillStyle = color
    c.beginPath()
    c.arc(this.sx(x), this.sy(y), lit ? 7 : 5, 0, Math.PI * 2)
    c.fill()
    if (this.state.labels) {
      c.fillStyle = lit ? ACCENT : '#d5f5ff'
      c.font = `${lit ? 'bold ' : ''}12px Rajdhani, sans-serif`
      c.fillText(label, this.sx(x) + 9, this.sy(y) + (below ? 18 : -8))
    }
  }

  private drawQuadratic(p: Record<string, number>): void {
    const q = quadratic(p.a, p.h, p.k)
    const c = this.ctx
    if (!this.hidden('axis') && !q.degenerate) {
      c.setLineDash([6, 6])
      c.strokeStyle = this.lit('axis') ? ACCENT : 'rgba(255,210,122,0.6)'
      c.lineWidth = this.lit('axis') ? 2 : 1
      c.beginPath()
      c.moveTo(this.sx(p.h), 0)
      c.lineTo(this.sx(p.h), this.h)
      c.stroke()
      c.setLineDash([])
    }
    if (!this.hidden('focus') && !q.degenerate) {
      c.setLineDash([2, 5])
      c.strokeStyle = this.lit('focus') ? ACCENT : 'rgba(196,140,255,0.6)'
      c.beginPath()
      c.moveTo(0, this.sy(q.directrix!))
      c.lineTo(this.w, this.sy(q.directrix!))
      c.stroke()
      c.setLineDash([])
      this.dot(q.focus!.x, q.focus!.y, '#c48cff', 'focus', this.lit('focus'), true)
    }
    if (!this.hidden('parabola')) this.curve((x) => p.a * (x - p.h) ** 2 + p.k, ACCENT, this.lit('parabola') ? 4 : 2.5)
    if (!q.degenerate && !this.hidden('vertex')) this.dot(p.h, p.k, '#ffd27a', `vertex (${+p.h.toFixed(2)}, ${+p.k.toFixed(2)})`, this.lit('vertex'))
    if (!this.hidden('roots')) for (const r of q.roots) this.dot(r, 0, '#4dffb8', `x = ${+r.toFixed(3)}`, this.lit('roots'))
    // When the vertex sits on the y-axis the two coincide: put this label below to keep both readable.
    if (!this.hidden('y-intercept')) this.dot(0, q.yIntercept, '#ff7a3d', `y-intercept ${+q.yIntercept.toFixed(3)}`, this.lit('y-intercept'), Math.abs(p.h) < 1e-9)
  }

  private drawProjectile(p: Record<string, number>): void {
    const r = projectile(p.speed, p.angle, p.gravity, p.height)
    const c = this.ctx
    // ground
    c.fillStyle = 'rgba(77,255,184,0.06)'
    c.fillRect(0, this.sy(0), this.w, this.h - this.sy(0))
    if (!this.hidden('trajectory')) this.curve((x) => r.at(x / r.vx).y, ACCENT, this.lit('trajectory') ? 3.5 : 2, 0, r.range)
    const tApex = r.vy / p.gravity
    if (!this.hidden('apex') && tApex > 0) this.dot(r.at(tApex).x, r.maxHeight, '#ffd27a', `apex ${r.maxHeight.toFixed(1)} m`, this.lit('apex'))
    if (!this.hidden('landing')) this.dot(r.range, 0, '#4dffb8', `lands ${r.range.toFixed(1)} m`, this.lit('landing'))
    const t = Math.min(this.t, r.flightTime)
    const pos = r.at(t)
    c.fillStyle = '#ffffff'
    c.beginPath()
    c.arc(this.sx(pos.x), this.sy(pos.y), 6, 0, Math.PI * 2)
    c.fill()
    if (!this.hidden('velocity')) {
      // Velocity vector: (vx, vy − g t), scaled for display.
      const vy = r.vy - p.gravity * t
      const k = ((this.view.x1 - this.view.x0) / 12) / Math.max(1, p.speed)
      c.strokeStyle = this.lit('velocity') ? ACCENT : '#ff7a3d'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(this.sx(pos.x), this.sy(pos.y))
      c.lineTo(this.sx(pos.x + r.vx * k), this.sy(pos.y + vy * k))
      c.stroke()
      if (this.state.labels) {
        c.fillStyle = '#ff9f6a'
        c.font = '12px Rajdhani, sans-serif'
        c.fillText(`v = ${Math.hypot(r.vx, vy).toFixed(1)} m/s  t = ${t.toFixed(2)} s`, this.sx(pos.x) + 10, this.sy(pos.y) + 18)
      }
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
  }
}
