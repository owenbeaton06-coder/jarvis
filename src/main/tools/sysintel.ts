// System Intelligence for JARVIS's conversation and voice: “why is my Mac running hot?”, “check for crypto
// miners”, “what's using my RAM?”, “run a complete health assessment”, “optimise my system, but ask first”.
// system_investigate only reads. system_action changes something and always asks you first.
import { z } from 'zod'
import { defineTool, type Tool, type ToolContext } from './registry'

const S = (ctx: ToolContext) => {
  if (!ctx.sysintel) throw new Error('System Intelligence runs in the JARVIS Mac app.')
  return ctx.sysintel
}
const gb = (b: number) => `${(b / 1024 ** 3).toFixed(1)} GB`
const j = (x: unknown) => JSON.stringify(x, null, 1).slice(0, 12000)

export const sysintelTools: Tool[] = [
  defineTool({
    name: 'system_investigate',
    description:
      'Investigate this Mac with live data (read-only). op: "health" complete health assessment; "hot" why the Mac is hot/slow (thermal pressure, heavy processes, memory, GPU, charging); "cpu" / "ram" top consumers with trends; "miners" crypto-miner detection (multiple correlated indicators, never CPU alone); "security" malware/spyware/remote-access/persistence investigation plus Gatekeeper, SIP, FileVault, firewall, XProtect; "background" background processes and startup items; "startup" startup items and what can be disabled; "network" connections and unusual activity; "battery" what drains the battery; "optimize" recommendations (changes nothing); "process" details for one pid or name; "explain" plain-English explanation of a process; "findings" open findings. Report evidence, say what macOS does not expose (e.g. temperatures), never claim a full antivirus scan.',
    schema: z.object({ op: z.enum(['health', 'hot', 'cpu', 'ram', 'miners', 'security', 'background', 'startup', 'network', 'battery', 'optimize', 'process', 'explain', 'findings']), pid: z.number().int().optional(), name: z.string().max(200).optional() }),
    risk: 'safe',
    category: 'system',
    describe: (i) => ({ title: `System investigation: ${i.op}`, detail: i.name ?? (i.pid ? String(i.pid) : '') }),
    run: async (i, ctx) => {
      const s = S(ctx)
      const pidOf = async () => {
        if (i.pid) return i.pid
        if (!i.name) throw new Error('Which process? Give a pid or name.')
        const ps = await s.processList()
        const m = ps.filter((p) => p.name.toLowerCase().includes(i.name!.toLowerCase())).sort((a, b) => b.cpu - a.cpu)[0]
        if (!m) throw new Error(`No running process matches “${i.name}”.`)
        return m.pid
      }
      switch (i.op) {
        case 'health': {
          const h = await s.health()
          return `${h.summary}\n${h.parts.map((p) => `• ${p.area}: ${p.score}/100 — ${p.note}`).join('\n')}${h.thermal.length ? `\nActivity: ${h.thermal.map((d) => d.title).join(', ')}` : ''}${h.findings.length ? `\nOpen findings: ${h.findings.map((f) => `${f.verdict} ${f.subject}`).join('; ')}` : ''}`
        }
        case 'hot': {
          const t = await s.thermal()
          return `${t.verdict}\nThermal pressure: ${t.thermal.pressure ?? 'unknown'}. CPU ${Math.round(t.cpu.now)}% now, ${t.cpu.avg15}% over 15 min${t.cpu.baselineThisHour !== null ? ` (normal for this hour: ${t.cpu.baselineThisHour}%)` : ''}. GPU ${t.gpu ?? '—'}%. Memory pressure ${t.memory.pressure ?? '—'}.\n${t.diagnoses.map((d) => `## ${d.title}\nWhat: ${d.what}\nWho: ${d.who.join(', ') || '—'}\nHow long: ${d.howLong}\nNormal: ${d.normal ? 'yes' : 'no'}\nWhy: ${d.why.join(' ')}\nRecommend: ${d.recommend.join(' ')}`).join('\n')}\nEnergy impact now: ${t.energy.slice(0, 5).map((e) => `${e.name} ${e.impact}`).join(', ')}\n${t.limits.join(' ')}`
        }
        case 'cpu':
        case 'ram': {
          const ps = await s.processList()
          const tr = new Map(s.trends(30).map((t) => [t.pid, t]))
          const top = [...ps].sort((a, b) => (i.op === 'cpu' ? b.cpu - a.cpu : b.memBytes - a.memBytes)).slice(0, 12)
          return top.map((p) => `• ${p.name} (pid ${p.pid}, ${p.cls}${p.signer ? `, ${p.signer}` : ''}): ${p.cpu}% CPU, ${gb(p.memBytes)}${tr.get(p.pid) ? ` — 30-min avg ${Math.round(tr.get(p.pid)!.avgCpu)}% CPU, memory ${tr.get(p.pid)!.memGrowth >= 0 ? '+' : ''}${gb(tr.get(p.pid)!.memGrowth)}` : ''}`).join('\n')
        }
        case 'miners': {
          const m = await s.miners()
          return `${m.assessments.length ? m.assessments.map((a) => `${a.verdict} (${Math.round(a.confidence * 100)}%): ${a.summary}\n${a.evidence.map((e) => `  – ${e.signal}: ${e.detail}`).join('\n')}`).join('\n') : 'NORMAL: no process shows signs of cryptocurrency mining.'}\n${m.note}`
        }
        case 'security': {
          const x = await s.security(false)
          const p = x.posture
          return `Security settings: Gatekeeper ${p.gatekeeper ? 'on' : p.gatekeeper === false ? 'OFF' : '?'}, SIP ${p.sip ? 'on' : p.sip === false ? 'OFF' : '?'}, FileVault ${p.fileVault ? 'on' : p.fileVault === false ? 'OFF' : '?'}, firewall ${p.firewall ? 'on' : p.firewall === false ? 'off' : '?'}, XProtect ${p.xprotect ?? '?'}.\nProcesses checked: ${x.scanned}. Findings:\n${x.assessments.map((a: { verdict: string; summary: string; evidence: { detail: string }[] }) => `• ${a.verdict}: ${a.summary} ${a.evidence.map((e) => e.detail).join(' ')}`).join('\n') || '• none'}\nRemote-access software running: ${x.remoteAccess.join(', ') || 'none'}\nStartup items with issues: ${x.startup.filter((s2: { issues: string[] }) => s2.issues.length).map((s2: { label: string; issues: string[] }) => `${s2.label} (${s2.issues.join(', ')})`).join('; ') || 'none'}\nListening for connections: ${x.listening.map((l: { proc: string; local: string }) => `${l.proc} ${l.local}`).slice(0, 15).join(', ') || 'none'}\nLimits: ${x.limits.join(' ')}`
        }
        case 'background':
        case 'startup': {
          const st = await s.startup()
          const ps = i.op === 'background' ? (await s.processList()).filter((p) => !p.path.includes('.app/') && p.cls !== 'macOS system').sort((a, b) => b.cpu - a.cpu).slice(0, 15) : []
          return `${ps.length ? `Background processes (not apps, not macOS):\n${ps.map((p) => `• ${p.name} (${p.cls}${p.signer ? `, ${p.signer}` : ''}) ${p.cpu}% CPU, ${gb(p.memBytes)} — ${p.path}`).join('\n')}\n` : ''}Startup items (${st.items.length} outside macOS; ${st.systemCount} belong to macOS):\n${st.items.map((it) => `• ${it.label} [${it.scope}${it.loaded ? ', running' : ''}] → ${it.program ?? '?'}${it.issues.length ? ` ⚠ ${it.issues.join(', ')}` : ''}`).join('\n')}`
        }
        case 'network':
          return j(await s.network())
        case 'battery': {
          const b = await s.battery()
          return `Battery ${b.battery.percent ?? '?'}% (${b.battery.state ?? '?'})${b.drainPerHour ? `, draining about ${b.drainPerHour}%/hour recently` : ''}. Highest energy impact: ${b.top.slice(0, 6).map((t) => `${t.name} ${t.impact.toFixed(0)}`).join(', ')}.\n${b.advice.join(' ')}`
        }
        case 'optimize': {
          const r = await s.recommendations()
          return `${r.recommendations.map((x) => `• ${x.title}. ${x.why}${x.action ? ` [can do: ${x.action.type} ${x.action.target}${x.action.pid ? ` pid ${x.action.pid}` : ''}]` : ''}`).join('\n') || 'Nothing to optimise right now.'}\nNothing was changed. Use system_action for any of these; each one asks the user first.`
        }
        case 'process':
          return j(await s.process(await pidOf()))
        case 'explain':
          return s.explain(await pidOf())
        case 'findings':
          return s.findings('open').map((f) => `• ${f.verdict} ${f.subject}: ${f.summary}`).join('\n') || 'No open findings.'
      }
    }
  }),
  defineTool({
    name: 'system_action',
    description: 'Make an approved change to this Mac. action: "quit" an app by name (graceful), "terminate" a process by pid (never critical macOS processes; force only if quitting failed), "disable_startup" one of the user’s startup items (plist path in ~/Library/LaunchAgents; restorable), "quarantine" a suspicious file in the user’s folders (restorable). Always asks the user first.',
    schema: z.object({ action: z.enum(['quit', 'terminate', 'disable_startup', 'quarantine']), target: z.string().max(2000).optional(), pid: z.number().int().optional(), force: z.boolean().optional(), reason: z.string().max(500) }),
    risk: 'always-confirm',
    category: 'system',
    describe: (i) => ({ title: `${i.action.replace('_', ' ')}: ${i.target ?? i.pid ?? ''}`, detail: i.reason }),
    run: async (i, ctx) => {
      const s = S(ctx)
      if (i.action === 'quit') return s.quit(i.target ?? '', true, 'you (approved in JARVIS)')
      if (i.action === 'terminate') {
        if (!i.pid) throw new Error('Give the pid.')
        return s.terminate(i.pid, true, !!i.force, 'you (approved in JARVIS)')
      }
      if (i.action === 'disable_startup') return s.disableStartup(i.target ?? '', true, 'you (approved in JARVIS)')
      return s.quarantineFile(i.target ?? '', true, 'you (approved in JARVIS)')
    }
  })
]
