// Bland AI (https://docs.bland.ai, read December 2026): an AI voice agent places a real phone call with a
// task, then reports the transcript, summary, recording and price. Only documented endpoints and fields:
//   POST /v1/calls            { phone_number (E.164), task, first_sentence, voice, wait_for_greeting,
//                               record, max_duration (minutes), language, metadata } → { status, call_id }
//   GET  /v1/calls/{call_id}  → status, queue_status, completed, answered_by, call_length, price, summary,
//                               concatenated_transcript, transcripts, recording_url, error_message, …
//   POST /v1/calls/{call_id}/stop → { status, message }
//   GET  /v1/me               → { status, billing: { current_balance }, total_calls }  (key check)
//   GET  /v1/voices           → { voices: [{ id, name, description, tags, … }] }
// Auth: the "authorization" header with "Bearer <key>". The key comes from the Keychain vault only.

export interface BlandCallRequest {
  phone_number: string
  task: string
  first_sentence?: string
  voice?: string
  wait_for_greeting?: boolean
  record?: boolean
  max_duration?: number
  language?: string
  metadata?: Record<string, unknown>
}
export interface BlandCallDetails {
  call_id: string
  status: string | null
  queue_status: string | null
  completed: boolean
  answered_by: string | null
  call_length: number | null
  price: number | null
  summary: string | null
  concatenated_transcript: string | null
  transcripts: { text: string; user: string; created_at?: string }[] | null
  recording_url: string | null
  error_message: string | null
  started_at: string | null
  end_at: string | null
  to: string | null
  from: string | null
}

export class BlandError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

export class BlandClient {
  constructor(
    private key: () => string | null,
    private base = 'https://api.bland.ai',
    private f: typeof fetch = fetch
  ) {}
  private async req<T>(method: 'GET' | 'POST', path: string, body?: unknown, key?: string): Promise<T> {
    const k = key ?? this.key()
    if (!k) throw new BlandError('No Bland AI key. Add it in Settings → Plugins & Integrations → Bland AI.', 0)
    let r: Response
    try {
      r = await this.f(`${this.base}${path}`, { method, headers: { authorization: `Bearer ${k}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000) })
    } catch (e) {
      throw new BlandError(`Could not reach Bland AI: ${e instanceof Error ? e.message : String(e)}`, 0)
    }
    let data: Record<string, unknown> = {}
    try {
      data = (await r.json()) as Record<string, unknown>
    } catch {
      /* non-JSON error page */
    }
    if (!r.ok || data.status === 'error') {
      const msg = String(data.message ?? data.error ?? (Array.isArray(data.errors) ? (data.errors as unknown[]).join('; ') : '') ?? '').slice(0, 300)
      if (r.status === 401 || r.status === 403) throw new BlandError(`Bland AI rejected the key or the account is restricted (${r.status})${msg ? `: ${msg}` : ''}.`, r.status)
      if (r.status === 429) throw new BlandError(`Bland AI rate limit (429)${msg ? `: ${msg}` : ''}.`, 429)
      throw new BlandError(`Bland AI error ${r.status}${msg ? `: ${msg}` : ''}`, r.status)
    }
    return data as T
  }
  /** Verify a key without placing a call. */
  async me(key?: string): Promise<{ status: string; balance: number | null; totalCalls: number | null }> {
    const d = await this.req<{ status?: string; billing?: { current_balance?: number }; total_calls?: number }>('GET', '/v1/me', undefined, key)
    return { status: d.status ?? 'unknown', balance: d.billing?.current_balance ?? null, totalCalls: d.total_calls ?? null }
  }
  async call(body: BlandCallRequest): Promise<{ callId: string; message: string }> {
    const d = await this.req<{ call_id?: string; message?: string }>('POST', '/v1/calls', body)
    if (!d.call_id) throw new BlandError(`Bland AI did not return a call id${d.message ? `: ${d.message}` : ''}.`, 0)
    return { callId: d.call_id, message: d.message ?? 'Call queued.' }
  }
  async details(callId: string): Promise<BlandCallDetails> {
    const d = await this.req<Record<string, unknown>>('GET', `/v1/calls/${encodeURIComponent(callId)}`)
    const s = (k: string) => (d[k] === undefined || d[k] === null ? null : String(d[k]))
    const n = (k: string) => (d[k] === undefined || d[k] === null || !Number.isFinite(Number(d[k])) ? null : Number(d[k]))
    return {
      call_id: String(d.call_id ?? callId),
      status: s('status'),
      queue_status: s('queue_status'),
      completed: d.completed === true,
      answered_by: s('answered_by'),
      call_length: n('call_length'),
      price: n('price'),
      summary: s('summary'),
      concatenated_transcript: s('concatenated_transcript'),
      transcripts: Array.isArray(d.transcripts) ? (d.transcripts as { text: string; user: string; created_at?: string }[]) : null,
      recording_url: s('recording_url'),
      error_message: s('error_message'),
      started_at: s('started_at'),
      end_at: s('end_at'),
      to: s('to'),
      from: s('from')
    }
  }
  async stop(callId: string): Promise<string> {
    const d = await this.req<{ message?: string }>('POST', `/v1/calls/${encodeURIComponent(callId)}/stop`)
    return d.message ?? 'Call ended.'
  }
  async voices(): Promise<{ id: string; name: string; description: string; tags: string[] }[]> {
    const d = await this.req<{ voices?: { id?: string; voice_id?: string; name?: string; description?: string; tags?: string[] }[] }>('GET', '/v1/voices')
    return (d.voices ?? []).map((v) => ({ id: String(v.id ?? v.voice_id ?? v.name ?? ''), name: String(v.name ?? ''), description: String(v.description ?? ''), tags: v.tags ?? [] })).filter((v) => v.name)
  }
}
