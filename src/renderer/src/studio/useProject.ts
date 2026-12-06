// The open project in the Video Creation Centre: local state with debounced autosave, undo/redo
// (timeline and creative documents), and live updates when background jobs change the project.
// Unsaved edits are flushed when the studio closes or the project changes, so nothing is lost.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Project, StudioJob } from '@shared/studio'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'

type Editable = Pick<Project, 'name' | 'description' | 'status' | 'category' | 'aspect' | 'resolution' | 'fps' | 'concept' | 'script' | 'storyboard' | 'continuity' | 'settings' | 'timeline'>
const KEYS: (keyof Editable)[] = ['name', 'description', 'status', 'category', 'aspect', 'resolution', 'fps', 'concept', 'script', 'storyboard', 'continuity', 'settings', 'timeline']

export interface ProjectState {
  project: Project | null
  loading: boolean
  error: string | null
  saving: 'saved' | 'pending' | 'saving' | 'error'
  /** Change the project (records an undo step unless `history: false`). */
  update: (f: (p: Project) => Partial<Editable>, o?: { history?: boolean; immediate?: boolean }) => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  /** Record an undo point before a continuous edit (slider drag), then update with history: false. */
  checkpoint: () => void
  reload: () => Promise<void>
  flush: () => Promise<void>
  jobs: StudioJob[]
}

export function useProject(id: number | null): ProjectState {
  const [project, setProject] = useState<Project | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<ProjectState['saving']>('saved')
  const [jobs, setJobs] = useState<StudioJob[]>([])
  const past = useRef<Project[]>([])
  const future = useRef<Project[]>([])
  const [, force] = useState(0)
  const pending = useRef<Partial<Editable>>({})
  const timer = useRef<number | null>(null)
  const cur = useRef<Project | null>(null)
  cur.current = project

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const p = cur.current
    const patch = pending.current
    if (!p || !Object.keys(patch).length) return
    pending.current = {}
    setSaving('saving')
    try {
      const r = await call('studio.save', p.id, patch)
      setProject((x) => (x && x.id === p.id ? { ...x, revision: r.revision, updatedAt: r.updatedAt } : x))
      setSaving(Object.keys(pending.current).length ? 'pending' : 'saved')
    } catch (e) {
      pending.current = { ...patch, ...pending.current }
      setSaving('error')
      toast(`Could not save: ${errText(e)}`, 'error')
    }
  }, [])

  const reload = useCallback(async () => {
    if (!id) return
    try {
      const p = await call('studio.get', id)
      setProject(p)
      setError(null)
    } catch (e) {
      setError(errText(e))
    }
  }, [id])

  useEffect(() => {
    past.current = []
    future.current = []
    pending.current = {}
    setProject(null)
    if (!id) return
    setLoading(true)
    void reload().finally(() => setLoading(false))
    void call('studio.jobs', id).then(setJobs, () => undefined)
    return () => void flush()
  }, [id])

  // Live updates: jobs change shots and assets; reload unless the user has edits waiting.
  useEffect(
    () =>
      window.jarvis.on((e) => {
        if (!id) return
        if (e.type === 'studio-job' && e.job.projectId === id) setJobs((js) => [e.job, ...js.filter((j) => j.id !== e.job.id)].sort((a, b) => b.id - a.id))
        if (e.type === 'studio-changed' && e.projectId === id && e.what !== 'saved') {
          if (Object.keys(pending.current).length) void flush().then(reload)
          else void reload()
        }
      }),
    [id]
  )
  useEffect(() => {
    const h = () => void flush()
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [])

  const schedule = (immediate?: boolean) => {
    setSaving('pending')
    if (timer.current) clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), immediate ? 0 : 700)
  }

  const update: ProjectState['update'] = (f, o = {}) => {
    const p = cur.current
    if (!p) return
    const patch = f(p)
    if (o.history !== false) {
      past.current = [...past.current.slice(-99), p]
      future.current = []
    }
    const next = { ...p, ...patch }
    cur.current = next
    setProject(next)
    pending.current = { ...pending.current, ...patch }
    schedule(o.immediate)
  }

  const restore = (to: Project) => {
    const p = cur.current
    if (!p) return
    const patch: Partial<Editable> = {}
    for (const k of KEYS) if (JSON.stringify(p[k]) !== JSON.stringify(to[k])) (patch as Record<string, unknown>)[k] = to[k]
    const next = { ...p, ...patch }
    cur.current = next
    setProject(next)
    pending.current = { ...pending.current, ...patch }
    schedule()
    force((x) => x + 1)
  }
  const undo = () => {
    const prev = past.current.pop()
    if (!prev || !cur.current) return
    future.current.push(cur.current)
    restore(prev)
  }
  const redo = () => {
    const nxt = future.current.pop()
    if (!nxt || !cur.current) return
    past.current.push(cur.current)
    restore(nxt)
  }

  const checkpoint = () => {
    if (!cur.current) return
    past.current = [...past.current.slice(-99), cur.current]
    future.current = []
    force((x) => x + 1)
  }

  return { project, loading, error, saving, update, undo, redo, checkpoint, canUndo: past.current.length > 0, canRedo: future.current.length > 0, reload, flush, jobs }
}
