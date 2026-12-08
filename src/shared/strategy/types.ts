// STRATEGIC INTELLIGENCE — Autonomous Opportunity Discovery: shared types.

export type DiscoveryCategory = 'technology' | 'business' | 'science' | 'software' | 'productivity' | 'market'
export const CATEGORIES: { id: DiscoveryCategory; label: string }[] = [
  { id: 'technology', label: 'Technology' },
  { id: 'business', label: 'Business' },
  { id: 'science', label: 'Science' },
  { id: 'software', label: 'Software' },
  { id: 'productivity', label: 'Your JARVIS' },
  { id: 'market', label: 'Market & industry' }
]

export type SourceId = 'hackernews' | 'github-issues' | 'github-repos' | 'arxiv-cs' | 'arxiv-science' | 'jarvis-internal' | 'patents'

export interface SourceInfo {
  id: SourceId
  name: string
  categories: DiscoveryCategory[]
  /** Needs a key or account the user has not configured. */
  needs: string | null
  enabled: boolean
  minIntervalMin: number
  lastRunAt: string | null
  lastError: string | null
  lastCount: number
}

/** One piece of evidence from a source. */
export interface Evidence {
  id: number
  source: SourceId
  url: string
  title: string
  text: string
  author: string | null
  publishedAt: string | null
  /** Demand signal from the source itself (points, reactions, stars, comments). */
  engagement: number
  category: DiscoveryCategory
  needs: string[]
  credibility: 'high' | 'medium' | 'low' | 'unknown'
}

export type OppStatus = 'new' | 'priority' | 'investigating' | 'needs-research' | 'saved' | 'approved' | 'project' | 'rejected' | 'archived'

export interface Dimension {
  /** 0–5, or null when there is not enough to judge. */
  score: number | null
  confidence: 'low' | 'medium' | 'high'
  reason: string
  /** true when this is JARVIS's estimate rather than a measured fact. */
  estimate: boolean
}

export type DimensionKey = 'novelty' | 'evidence' | 'impact' | 'usefulness' | 'feasibility' | 'complexity' | 'competition' | 'risk' | 'uncertainty'
export const DIMENSIONS: { key: DimensionKey; label: string; higherIsBetter: boolean }[] = [
  { key: 'impact', label: 'Potential impact', higherIsBetter: true },
  { key: 'usefulness', label: 'Practical usefulness', higherIsBetter: true },
  { key: 'evidence', label: 'Evidence quality', higherIsBetter: true },
  { key: 'novelty', label: 'Novelty', higherIsBetter: true },
  { key: 'feasibility', label: 'Technical feasibility', higherIsBetter: true },
  { key: 'complexity', label: 'Estimated complexity', higherIsBetter: false },
  { key: 'competition', label: 'Competition', higherIsBetter: false },
  { key: 'risk', label: 'Risk', higherIsBetter: false },
  { key: 'uncertainty', label: 'Uncertainty', higherIsBetter: false }
]

export interface Opportunity {
  id: number
  title: string
  category: DiscoveryCategory
  summary: string
  terms: string[]
  status: OppStatus
  dims: Record<DimensionKey, Dimension>
  /** A ranking aid built from the dimensions — not an objective measure. */
  priority: number
  evidence: Evidence[]
  report: string | null
  reportBy: 'ai' | 'jarvis' | null
  researchTaskIds: number[]
  projectId: number | null
  engProjectId: number | null
  history: { at: string; what: string }[]
  firstSeen: string
  updatedAt: string
}

export interface ScanRecord {
  id: number
  at: string
  finishedAt: string | null
  /** items = new evidence stored; fetched = items the source returned (duplicates are not stored twice). */
  sources: { id: SourceId; items: number; fetched?: number; error: string | null }[]
  newEvidence: number
  newOpportunities: number
  updatedOpportunities: number
  status: 'running' | 'done' | 'failed'
  note: string
}

export interface DiscoveryConfig {
  enabled: boolean
  categories: DiscoveryCategory[]
  maxItemsPerSource: number
  /** Minimum evidence items before something becomes an opportunity. */
  minEvidence: number
  notifyMinPriority: number
  /** Research runs JARVIS may start ON ITS OWN per day (rules); 0 = never. Your own requests are not limited. */
  maxAutoResearchPerDay: number
}

export const DISCOVERY_AGENTS: { id: string; name: string; does: string }[] = [
  { id: 'technology', name: 'Technology Researcher', does: 'New AI and computing research (arXiv) and emerging technologies.' },
  { id: 'science', name: 'Scientific Researcher', does: 'Newly published science and the open questions papers state; never presents a hypothesis as a discovery.' },
  { id: 'business', name: 'Business Opportunity Researcher', does: 'Unmet needs people describe publicly (Hacker News).' },
  { id: 'software', name: 'Software Opportunity Researcher', does: 'Highly requested features and developer pain points (GitHub issues).' },
  { id: 'market', name: 'Market Analyst', does: 'Existing solutions and competition (GitHub repositories), demand signals.' },
  { id: 'productivity', name: 'Productivity Analyst', does: 'Your own JARVIS usage: failing tools, repeated requests, unused or unconfigured capabilities.' },
  { id: 'evaluator', name: 'Opportunity Evaluator', does: 'Scores each opportunity on separate dimensions with confidence and reasons.' },
  { id: 'verifier', name: 'Research Verification Agent', does: 'Requires independent sources before calling evidence strong; runs deeper research on request.' },
  { id: 'reporter', name: 'Opportunity Report Generator', does: 'Writes the eight-section report from the evidence only, marking estimates.' }
]
