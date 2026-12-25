// OPERATIONS REPORTS. The figures come from JARVIS's own records; no AI writes them, so nothing in them is guessed.
export interface OpsReport {
  kind: 'daily' | 'weekly'; from: string; to: string; label: string
  accomplished: { at: string; title: string; by: string }[]
  discoveries: { title: string; source: string }[]
  objectives: { id: number; name: string; progress: number; pace: string; due: string | null; reasons: string[] }[]
  agents: { name: string; completed: number; failed: number; tokens: number }[]
  failures: { at: string; title: string; why: string }[]
  problems: { title: string; detail: string }[]
  improvements: { title: string; status: string }[]
  next: { title: string; when: string }[]
  totals: { missions: number; missionsFailed: number; tasks: number; tokens: number; decisions: number; messages: number; refused: number }
}
const L = (xs: string[], none: string) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : none)
const n = (x: number) => x.toLocaleString('en-CA')
/** The report in one or two plain sentences. */
export function headline(r: OpsReport): string {
  const t = r.totals, late = r.objectives.filter((o) => ['behind', 'overdue'].includes(o.pace)).length
  const did = [t.missions ? `finished ${t.missions} mission${t.missions === 1 ? '' : 's'}` : '', t.tasks ? `completed ${t.tasks} agent task${t.tasks === 1 ? '' : 's'}` : ''].filter(Boolean)
  return `${did.length ? `The agents ${did.join(' and ')}.` : 'The agents had no work.'}${r.failures.length ? ` ${r.failures.length} thing${r.failures.length === 1 ? '' : 's'} failed.` : ' Nothing failed.'}${late ? ` ${late} objective${late === 1 ? ' is' : 's are'} behind.` : ''}`
}
export function reportMarkdown(r: OpsReport): string {
  return `# ${r.kind === 'daily' ? 'Daily' : 'Weekly'} operations report: ${r.label}

${headline(r)}

## What was accomplished

${L(r.accomplished.map((x) => `${x.title} (${x.by})`), 'Nothing was finished in this period.')}

## Discoveries

${L(r.discoveries.map((x) => `${x.title} (${x.source})`), 'None.')}

## Objectives

${L(r.objectives.map((o) => `${o.name}: ${o.progress}%, ${o.pace}${o.due ? `, due ${o.due}` : ''}${o.reasons.length ? `. ${o.reasons.join(' ')}` : ''}`), 'No open objectives.')}

## Agents

${r.agents.length ? `| Agent | Completed | Failed | Tokens |\n| --- | ---: | ---: | ---: |\n${r.agents.map((a) => `| ${a.name.replace(/\|/g, '/')} | ${a.completed} | ${a.failed} | ${n(a.tokens)} |`).join('\n')}` : 'No agent worked in this period.'}

## What failed

${L(r.failures.map((f) => `${f.title}${f.why ? `: ${f.why}` : ''}`), 'Nothing.')}

## Problems in JARVIS

${L(r.problems.map((p) => `${p.title}: ${p.detail}`), 'None found.')}

## Suggested improvements

${L(r.improvements.map((i) => `${i.title} (${i.status})`), 'None.')}

## Coming up

${L(r.next.map((x) => `${x.title} (${x.when})`), 'Nothing is scheduled.')}
`
}
const cell = (v: unknown) => { const s = String(v ?? ''); const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe }
export function reportCsv(r: OpsReport): string {
  const rows: unknown[][] = [['Section', 'Item', 'Detail', 'Value']]
  for (const x of r.accomplished) rows.push(['Accomplished', x.title, x.by, x.at])
  for (const x of r.discoveries) rows.push(['Discovery', x.title, x.source, ''])
  for (const x of r.objectives) rows.push(['Objective', x.name, `${x.pace}${x.due ? `, due ${x.due}` : ''}`, x.progress])
  for (const x of r.agents) rows.push(['Agent', x.name, `${x.failed} failed, ${x.tokens} tokens`, x.completed])
  for (const x of r.failures) rows.push(['Failure', x.title, x.why, x.at])
  for (const x of r.problems) rows.push(['Problem', x.title, x.detail, ''])
  for (const x of r.improvements) rows.push(['Improvement', x.title, x.status, ''])
  for (const x of r.next) rows.push(['Coming up', x.title, x.when, ''])
  return rows.map((x) => x.map(cell).join(',')).join('\n')
}
