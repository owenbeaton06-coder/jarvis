// The Cybersecurity Centre in chat and voice: “how secure am I?”, “was my email in a breach?”, “investigate that
// sign-in”. It reads and advises. A change is only ever prepared here; you approve it in Incident Response.
// Nothing returned contains a password, a key, a full address or the text of an email.
import { z } from 'zod'
import { CHECK_INFO, STANDING_LABEL } from '@shared/security'
import { defineTool, type Tool } from './registry'

const need = <T>(x: T | undefined): T => { if (!x) throw new Error('The Cybersecurity Centre runs in the JARVIS Mac app.'); return x }
export const securityTools: Tool[] = [
  defineTool({
    name: 'security_centre',
    description: 'JARVIS’s Cybersecurity Centre: security score, accounts (two-step, passkeys, recovery), data breaches and keys left in code, this Mac’s protections, signed-in devices, app permissions, browser extensions, network connections, threats and incident response. op: "overview" score, open findings and top advice; "accounts"; "credentials"; "devices"; "permissions"; "network"; "threats"; "incidents"; "investigate" (id = incident) lets the security agent gather evidence and make a response plan; "report" (id = incident for an incident report, otherwise the weekly report); "check" runs every check now; "blind_spots" what can’t be seen and why; "connections" how findings, accounts, devices and addresses are linked. Always keep “verified” apart from “suspected”, and never call something an attack unless the result says it is confirmed.',
    schema: z.object({ op: z.enum(['overview', 'accounts', 'credentials', 'devices', 'permissions', 'network', 'threats', 'incidents', 'investigate', 'report', 'check', 'blind_spots', 'connections']), id: z.number().int().positive().optional() }),
    risk: 'safe',
    category: 'system',
    describe: (i) => ({ title: `Cybersecurity: ${i.op.replace('_', ' ')}`, detail: i.id ? `Incident ${i.id}` : '' }),
    run: async (i, ctx) => {
      const s = need(ctx.security)
      const L = (xs: string[], none: string) => (xs.length ? xs.map((x) => `• ${x}`).join('\n') : none)
      const threat = (t: ReturnType<typeof s.threats>[number]) => `${t.title}: ${t.observed}. ${t.severity}, ${STANDING_LABEL[t.standing].toLowerCase()}, ${Math.round(t.confidence * 100)}% sure${t.incidentId ? `, incident ${t.incidentId}` : ''}`
      switch (i.op) {
        case 'accounts': return L(s.accounts().map((a) => `${a.label} (${a.source === 'you' ? 'added by you' : 'connected'}): ${a.checks.map((c) => `${CHECK_INFO[c.check].label} ${c.ok === null ? 'unknown' : `${c.ok ? 'yes' : 'NO'} [${c.basis === 'verified' ? 'verified' : 'you said so'}]`}`).join('; ')}`), 'No accounts yet. Add them in the Cybersecurity Centre.')
        case 'credentials': { const c = s.credentials(); return `${L(c.exposures.filter((e) => e.status === 'open' && e.severity !== 'info').slice(0, 25).map((e) => `${e.title} (${e.severity})`), 'No open exposure found.')}\nAddresses watched: ${c.emails.length}${c.hibp ? '' : ' (looking them up needs a Have I Been Pwned key)'}. Folders checked: ${c.folders.length}.\nCompanies you use that had a breach (your account may not be included): ${c.company.map((b) => `${b.title} ${b.date.slice(0, 4)}`).join(', ') || 'none listed'}.\nDue for a change: ${c.rotation.filter((r) => r.due).map((r) => r.label).join(', ') || 'none'}.` }
        case 'devices': { const v = s.deviceView(); return `${L(v.checks.map((c) => `${c.label}: ${c.detail}`), 'This Mac has not been checked yet.')}\nSigned in to JARVIS:\n${L(v.devices.map((d) => `${d.name}${d.current ? ' (this one)' : ''}: ${d.trust}`), 'none')}\nStartup items worth a look: ${v.startup.filter((x) => x.severity !== 'info' && !x.ok).map((x) => `${x.label} (${x.detail.reasons.join(', ')})`).join('; ') || 'none'}.` }
        case 'permissions': { const p = s.permissions(); return `${p.restricted ? 'macOS hides part or all of the app permission list until JARVIS has Full Disk Access.\n' : ''}${L(p.grants.map((g) => `${g.label}: ${g.detail.permission}`), 'No app permission visible.')}\nExtensions: ${p.extensions.map((e) => `${e.label} in ${e.detail.browser}${e.detail.reasons.length ? ` (${e.detail.reasons.join(', ')})` : ''}`).join('; ') || 'none found'}.` }
        case 'network': { const n = ctx.anomaly!.networkView(); return L(n.apps.slice(0, 20).map((a) => `${a.app}: ${a.remotes.length} connection(s)${a.open.length ? `, accepts connections on ${a.open.join(', ')}` : ''}${a.remotes.filter((r) => r.listed).map((r) => `. ${r.ip} is on ${r.listed}`).join('')}`), 'No connections recorded yet.') }
        case 'threats': return L(s.threats().slice(0, 25).map(threat), 'No open finding.')
        case 'incidents': return L(s.incidents().slice(0, 20).map((x) => `${x.id}: ${x.title} (${x.severity}, ${x.status.replace('_', ' ')}, ${x.done} of ${x.steps} steps done)`), 'No incidents.')
        case 'investigate': {
          const id = i.id ?? s.incidents().find((x) => ['open', 'investigating', 'confirmed'].includes(x.status))?.id
          if (!id) return 'There is no open incident to investigate.'
          const c = s.investigate(id)
          return `${c.title} (${c.severity})\n${c.agent!.verdict}\n${L(c.agent!.steps.map((x) => `${x.title}: ${x.result}`), '')}\nWhat to do:\n${L(c.agent!.plan.map((p) => p.text), '')}`
        }
        case 'report': { const r = i.id ? s.incidentReport(i.id) : s.report('weekly'); return `${r.title}\n\n${r.body}` }
        case 'check': { const r = await s.check(); return r.ran ? `Ran ${r.ran} checks, ${r.failed} could not finish.\n${s.report('daily').body}` : 'A check is already running.' }
        case 'blind_spots': return L(s.coverage().filter((c) => c.state !== 'on').map((c) => `${c.label}: ${c.why}`), 'Everything JARVIS can watch is on.')
        case 'connections': { const g = s.graph(); const n = new Map(g.nodes.map((x) => [x.id, x.label])); return L(g.edges.slice(0, 60).map((e) => `${n.get(e.a)} ↔ ${n.get(e.b)}: ${e.why}`), 'Nothing is linked yet.') }
        default: {
          const o = s.overview()
          return `Security score ${o.posture.score ?? 'not known yet'}${o.posture.score === null ? '' : `/100 (${o.posture.label})`}, seeing ${Math.round(o.posture.coverage * 100)}% of what it should. ${o.posture.cap ?? ''}\n${o.posture.parts.map((p) => `${p.label}: ${p.score ?? 'unknown'}`).join(', ')}.\nOpen findings: ${o.counts.threats} (${o.counts.confirmed} confirmed by you, ${o.counts.suspected} only suspected). Exposed credentials: ${o.counts.exposed}.\n${L(s.threats().slice(0, 6).map(threat), 'Nothing open.')}\nBest next steps:\n${L(o.recommendations.slice(0, 6).map((r) => `${r.title}. ${r.why}`), 'None.')}`
        }
      }
    }
  }),
  defineTool({
    name: 'security_schedule',
    description: 'Change when the Cybersecurity Centre checks and reports: daily check on or off and its hour (0-23), weekly report on or off and its day (0 = Sunday).',
    schema: z.object({ daily: z.boolean().optional(), daily_hour: z.number().int().min(0).max(23).optional(), weekly: z.boolean().optional(), weekday: z.number().int().min(0).max(6).optional() }),
    risk: 'confirm',
    category: 'system',
    describe: (i) => ({ title: 'Change the security schedule', detail: [i.daily !== undefined && `daily check ${i.daily ? 'on' : 'off'}`, i.daily_hour !== undefined && `at ${i.daily_hour}:00`, i.weekly !== undefined && `weekly report ${i.weekly ? 'on' : 'off'}`, i.weekday !== undefined && `day ${i.weekday}`].filter(Boolean).join(', ') }),
    run: async (i, ctx) => {
      const s = need(ctx.security).setSettings({ ...(i.daily !== undefined ? { daily: i.daily } : {}), ...(i.daily_hour !== undefined ? { dailyHour: i.daily_hour } : {}), ...(i.weekly !== undefined ? { weekly: i.weekly } : {}), ...(i.weekday !== undefined ? { weekday: i.weekday } : {}) }, 'you, through chat')
      return `Daily check ${s.daily ? `at ${s.dailyHour}:00` : 'off'}. Weekly report ${s.weekly ? `on day ${s.weekday}` : 'off'}.`
    }
  })
]
