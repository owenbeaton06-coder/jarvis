// The companion orb: layered CSS (GPU-composited transforms and opacity) for every state; a small
// animation loop runs only while listening or speaking, to follow the real audio level.
import { useEffect, useRef } from 'react'
import { Eye } from 'lucide-react'
import type { CompanionStyle, CompanionVisual } from '@shared/types'
import { live } from './visual'

function wavePath(level: number, t: number): string {
  const pts: string[] = []
  const n = 72
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2
    const r = 41 + level * 7 * (0.55 * Math.sin(a * 5 + t * 3.1) + 0.45 * Math.sin(a * 9 - t * 4.3))
    pts.push(`${(50 + r * Math.cos(a)).toFixed(2)},${(50 + r * Math.sin(a)).toFixed(2)}`)
  }
  return `M${pts.join('L')}Z`
}

export function Orb({ visual, style, size, screenAware, badge }: { visual: CompanionVisual; style: CompanionStyle; size: number; screenAware: boolean; badge: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const wave = useRef<SVGPathElement>(null)
  const audio = visual === 'listening' || visual === 'speaking'

  useEffect(() => {
    if (!audio || style === 'icon') return
    let raf = 0
    let last = 0
    let lvl = 0
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (now - last < 33) return // ~30 fps is plenty for a level meter
      last = now
      const target = visual === 'listening' ? live.mic : live.tts
      lvl += (target - lvl) * 0.35
      root.current?.style.setProperty('--lvl', lvl.toFixed(3))
      wave.current?.setAttribute('d', wavePath(Math.min(1, lvl * 1.6), now / 1000))
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      root.current?.style.setProperty('--lvl', '0')
    }
  }, [audio, visual, style])

  const d = style === 'icon' ? 30 : style === 'pill' ? Math.round(size * 0.6) : size
  return (
    <div ref={root} className="orb" data-state={visual} data-style={style} style={{ ['--orb' as string]: `${d}px` }}>
      <div className="orb-glow" />
      {style !== 'minimal' && style !== 'icon' && (
        <svg className="orb-wave" viewBox="0 0 100 100" aria-hidden>
          <path ref={wave} d={wavePath(0, 0)} />
        </svg>
      )}
      {style !== 'minimal' && <div className="orb-ring" />}
      <div className="orb-shell">
        <div className="orb-core" />
        {style !== 'icon' && <div className="orb-sheen" />}
      </div>
      {screenAware && (
        <span className="orb-eye" title="Screen awareness is on">
          <Eye size={Math.max(9, Math.round(d * 0.16))} />
        </span>
      )}
      {badge && <span className="orb-badge" />}
    </div>
  )
}
