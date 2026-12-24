// One broken screen must not blank the whole app: it says what happened, offers a retry, and tells App Health.
import { Component, type ReactNode } from 'react'
import { call } from '../lib/rpc'
export const fault = (place: string, e: unknown): void => { if (window.jarvis?.platform !== 'web') void call('ops.fault', place.slice(0, 80), String((e as Error)?.message ?? e).slice(0, 1900)).catch(() => undefined) }
export class Boundary extends Component<{ place: string; children: ReactNode; className?: string }, { error: string | null }> {
  override state = { error: null as string | null }
  static getDerivedStateFromError(e: unknown) { return { error: String((e as Error)?.message ?? e) } }
  override componentDidCatch(e: unknown) { fault(this.props.place, e) }
  override render() {
    if (!this.state.error) return this.props.children
    return <section className={`hud-panel p-6 ${this.props.className ?? ''}`} role="alert"><p className="text-[14px] text-ink">This screen stopped working.</p><p className="mt-1 text-[13px] text-muted">{this.state.error}</p><p className="mt-1 text-[13px] text-muted">The rest of JARVIS still works, and App Health has a note of it.</p><button className="hud-btn mt-3 text-[12.5px]" onClick={() => this.setState({ error: null })}>Try again</button></section>
  }
}
/** Errors outside of drawing a screen: a failed click handler or a forgotten promise. */
export function watchFaults(): void {
  const s = () => location.hash.slice(1) || 'main window'
  window.addEventListener('error', (e) => { if (e.message && !/ResizeObserver loop/.test(e.message)) fault(s(), e.error ?? e.message) })
  // A refused request is already counted where it was refused.
  window.addEventListener('unhandledrejection', (e) => { if (!/Error invoking remote method/.test(String((e.reason as Error)?.message ?? e.reason))) fault(s(), e.reason) })
}
