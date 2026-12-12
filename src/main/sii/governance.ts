// SII governance, enforced in the main process (the renderer only displays it). Every authorization is
// decided by the shared rule (`decide`) and written to the append-only audit log. Level 2/3 actions run
// only against an approval the user granted for that proposal and action, which is used once. No code
// path lets JARVIS change governance: those settings change only on a user call, and they can only ever
// make Level 2/3 stricter (the approval requirement itself is not a setting).
import type { Actor, ApprovalRequest, Decision, GovernanceState, SiiAction, SiiSettings } from '@shared/sii'
import { ACTION_LEVEL, LEVEL_LABEL, decide } from '@shared/sii'
import type { SiiStore } from './store'

export class GovernanceError extends Error {
  constructor(
    message: string,
    readonly decision: Decision
  ) {
    super(message)
  }
}

const GOVERNANCE_KEYS: (keyof GovernanceState)[] = ['enabled', 'paused', 'autonomous', 'level1Autonomous']

export class Governance {
  constructor(
    private store: SiiStore,
    private hooks: { changed?: () => void; notify?: (title: string, body: string, level?: 'info' | 'warn') => void } = {}
  ) {}

  state(): GovernanceState {
    return this.store.settings().governance
  }

  /**
   * May `actor` perform `action` now? Level 2/3 additionally require `approvalId`: an approved, unused
   * approval of exactly this action for this proposal. Throws (and audits) when not allowed.
   */
  authorize(action: SiiAction, actor: Actor, o: { proposalId?: string; approvalId?: number | null; target?: string; detail?: string } = {}): Decision {
    const d = decide(action, actor, this.state())
    const target = o.target ?? o.proposalId ?? null
    if (!d.allowed) {
      this.store.audit(actor, action, d.level, false, target, `${d.reason}${o.detail ? ` — ${o.detail}` : ''}`)
      throw new GovernanceError(d.reason, d)
    }
    if (d.needsApproval) {
      const a = o.approvalId ? this.store.approval(o.approvalId) : null
      const valid = !!a && a.status === 'approved' && !a.used && a.action === action && a.proposalId === o.proposalId
      if (!valid) {
        const why = `${LEVEL_LABEL[d.level]} (${action}) needs your approval for this proposal${a ? (a.used ? '; that approval was already used' : a.status !== 'approved' ? `; the request is ${a.status}` : '; it was for a different action') : ''}.`
        this.store.audit(actor, action, d.level, false, target, why)
        throw new GovernanceError(why, { ...d, allowed: false, reason: why })
      }
      // One approval authorizes one action, once.
      this.store.writeApproval(a.id, 'used', null)
    }
    this.store.audit(actor, action, d.level, true, target, `${d.reason}${o.approvalId ? ` (approval #${o.approvalId})` : ''}${o.detail ? ` — ${o.detail}` : ''}`)
    return d
  }

  /** Ask the user (persisted; shown in Evolution Centre and as a notification). */
  request(proposalId: string, action: SiiAction, title: string, risk: string, actor: Actor = 'jarvis'): ApprovalRequest {
    const level = ACTION_LEVEL[action]
    const r = this.store.requestApproval(proposalId, action, level, title, risk)
    this.store.audit(actor, `request:${action}`, level, true, proposalId, title)
    this.hooks.notify?.(`Approval needed: ${title}`, risk.slice(0, 200), 'warn')
    this.hooks.changed?.()
    return r
  }

  /** The user's decision. Only callable from the user's own RPC (never from a tool or a job). */
  decideApproval(id: number, decision: 'approve' | 'reject', note: string | null, actor: Actor): ApprovalRequest {
    if (actor !== 'user') {
      this.store.audit(actor, `decide-approval`, 3, false, String(id), 'Only the user can approve or reject.')
      throw new GovernanceError('Only you can approve or reject.', { allowed: false, level: 3, needsApproval: true, confirmations: 1, reason: 'user only' })
    }
    const a = this.store.approval(id)
    if (!a) throw new Error(`Approval #${id} not found.`)
    if (a.status !== 'pending') throw new Error(`Approval #${id} was already ${a.status}.`)
    this.store.writeApproval(id, decision === 'approve' ? 'approved' : 'rejected', note)
    this.store.audit('user', `${decision}:${a.action}`, a.level, true, a.proposalId, note ?? '')
    this.hooks.changed?.()
    return this.store.approval(id)!
  }

  /** Change SII settings. Governance fields (and only those) require the user; JARVIS can never change them. */
  updateSettings(patch: Partial<SiiSettings>, actor: Actor): SiiSettings {
    const touchesGovernance = !!patch.governance && GOVERNANCE_KEYS.some((k) => k in (patch.governance as object))
    if (touchesGovernance && actor !== 'user') {
      this.store.audit(actor, 'governance-change', 3, false, 'settings', 'JARVIS may not change its own governance.')
      throw new GovernanceError('JARVIS may not change its own governance rules.', { allowed: false, level: 3, needsApproval: true, confirmations: 2, reason: 'governance is user-only' })
    }
    if (actor !== 'user' && (patch.budgets || patch.repoProjectId !== undefined)) {
      this.store.audit(actor, 'settings-change', 2, false, 'settings', 'Budgets and repository access are user settings.')
      throw new GovernanceError('Only you can change budgets or repository access.', { allowed: false, level: 2, needsApproval: true, confirmations: 1, reason: 'user only' })
    }
    const cur = this.store.settings()
    const next: SiiSettings = {
      ...cur,
      ...patch,
      governance: { ...cur.governance, ...(patch.governance ?? {}) },
      notify: { ...cur.notify, ...(patch.notify ?? {}) },
      budgets: { ...cur.budgets, ...(patch.budgets ?? {}) },
      scoring: { ...cur.scoring, ...(patch.scoring ?? {}), weights: { ...cur.scoring.weights, ...(patch.scoring?.weights ?? {}) } },
      human: { ...cur.human, ...(patch.human ?? {}) },
      prices: { ...cur.prices, ...(patch.prices ?? {}) }
    }
    this.store.writeSettings(next)
    const changed = Object.keys(patch).join(', ')
    this.store.audit(actor, touchesGovernance ? 'governance-change' : 'settings-change', touchesGovernance ? 3 : 0, true, 'settings', `${changed}${touchesGovernance ? `: ${JSON.stringify(patch.governance)}` : ''}`)
    if (patch.governance?.paused !== undefined) this.store.history('evolution', patch.governance.paused ? 'pause' : 'resume', patch.governance.paused ? 'Emergency pause turned on' : 'Emergency pause lifted', '', null)
    this.hooks.changed?.()
    return next
  }
}
