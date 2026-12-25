// The combined report of a finished group, with what the check of the results found and a way back to each result.
import { call } from '../../lib/rpc'
import { Box } from '../../ops/ui'
import { Text, useCentre, words } from '../parts'

export function Report({ id, onOpen }: { id: string; onOpen: (taskId: string) => void }) {
  const [v] = useCentre(() => call('wf.mission', id), [id])
  const m = v?.mission, s = m?.synthesis
  if (!m?.result) return null
  return (
    <Box title="Combined report" testid="pl-report">
      {m.error && <p className="mb-2 text-[12.5px] text-amber">{m.error}</p>}
      <div className="max-h-[420px] overflow-y-auto whitespace-pre-wrap text-[13px] text-ink scroll-thin [overflow-wrap:anywhere]">{m.result}</div>
      {s && <div className="mt-3 space-y-2 border-t border-white/10 pt-2">
        {s.conflicts.length > 0 && <div data-testid="pl-conflicts"><h4 className="text-[13px] text-ink">Results that disagree</h4>{s.conflicts.map((c, i) => <Text key={i}>“{c.textA}” against “{c.textB}”</Text>)}</div>}
        {s.unsupported.length > 0 && <Text>Figures in the report that are in no result: {s.unsupported.join(', ')}. Check them before you use them.</Text>}
        {s.repeated > 0 && <Text>{s.repeated} sentence{s.repeated === 1 ? '' : 's'} that several agents wrote {s.repeated === 1 ? 'was' : 'were'} used once.</Text>}
        <h4 className="text-[13px] text-ink">Original results</h4>
        <ul>{s.parts.map((p) => <li key={p.taskId} className="py-0.5 text-[12.5px] text-muted"><button className="text-left text-accent underline decoration-accent/40 underline-offset-2" onClick={() => onOpen(p.taskId)} data-testid="pl-part">{p.title}</button> by {p.agent}, {words(p.status).toLowerCase()}{p.verified === true ? ', evidence checked' : p.verified === false ? ', evidence check failed' : ''}</li>)}</ul>
      </div>}
    </Box>
  )
}
