// 3D Design Studio workspace. Left: object library, templates, materials and imported assets. Centre:
// the 3D viewport (or the 2D floor plan). Right: properties, scene hierarchy and estimates. Bottom: views,
// floors, camera, quality and lighting. The AI design assistant edits the real scene through validated
// operations; structural changes are previewed and confirmed first. Undo/redo, autosave and versions.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Box, Boxes, Copy, Download, Eye, Footprints, Grid3x3, Group as GroupIcon, History, Layers, Lightbulb, Magnet, Maximize, Move, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Redo2, RotateCw, Ruler, Save, Scaling, Send, Sparkles, Trash2, Undo2, Ungroup, Upload, Video, Wand2 } from 'lucide-react'
import { MATERIAL, MATERIALS, OBJECT, OBJECTS, type ObjCategory } from '@shared/design/catalog'
import { apply, applyAll, estimate, floorElevation, measurements, roomArea, ROOM_NAME, type DesignDoc, type Obj, type Op, type Room, type RoomType } from '@shared/design/model'
import { call, errText } from '../../lib/rpc'
import { toast, useStore } from '../../state/store'
import { DesignViewport, modelSize, type ViewMode } from './viewport'
import { Plan2D, type PlanTool } from './Plan2D'

type Assist = Awaited<ReturnType<typeof window.jarvis.call<'tools.assist'>>>
const TEMPLATES: { group: string; name: string; text: string }[] = [
  { group: 'Rooms', name: 'Bedroom', text: 'a bedroom of 14 m2' },
  { group: 'Rooms', name: 'Primary bedroom', text: 'a large primary bedroom of 22 m2' },
  { group: 'Rooms', name: 'Bathroom', text: 'a bathroom of 7 m2' },
  { group: 'Rooms', name: 'Kitchen', text: 'a kitchen of 20 m2' },
  { group: 'Rooms', name: 'Living room', text: 'a living room of 30 m2' },
  { group: 'Rooms', name: 'Home office', text: 'an office of 12 m2' },
  { group: 'Homes', name: 'Apartment', text: 'a modern two bedroom apartment with one bathroom' },
  { group: 'Homes', name: 'Bungalow', text: 'a scandinavian bungalow with three bedrooms, two bathrooms, a garden and a patio' },
  { group: 'Homes', name: 'Family house', text: 'a modern two-storey family house with four bedrooms, three bathrooms, an office, a two-car garage, a patio and a garden' },
  { group: 'Homes', name: 'Luxury mansion', text: 'a luxury two-storey mansion with six bedrooms, five bathrooms, a home cinema, a gym, a three-car garage, a swimming pool, a patio and a garden' },
  { group: 'Buildings', name: 'Office building', text: 'a modern office building with three floors and parking' },
  { group: 'Outdoor', name: 'Backyard with pool', text: 'a modern bungalow with two bedrooms, a swimming pool, a patio, an outdoor kitchen, a fence and a garden' }
]

export function Studio3D({ projectId, onBack }: { projectId: number; onBack: () => void }) {
  const [doc, setDoc] = useState<DesignDoc | null>(null)
  const [meta, setMeta] = useState<{ name: string; revision: number } | null>(null)
  const hist = useRef<{ past: DesignDoc[]; future: DesignDoc[] }>({ past: [], future: [] })
  const [sel, setSel] = useState<string[]>([])
  const [view, setView] = useState<ViewMode | 'plan'>('3d')
  const [floor, setFloor] = useState(0)
  const [ortho, setOrtho] = useState(false)
  const [snap, setSnap] = useState(true)
  const [gizmo, setGizmo] = useState<'translate' | 'rotate' | 'scale'>('translate')
  const [roof, setRoof] = useState(false)
  const [left, setLeft] = useState(true)
  const [right, setRight] = useState(true)
  const [assistOpen, setAssistOpen] = useState(false)
  const [planTool, setPlanTool] = useState<PlanTool>('select')
  const [status, setStatus] = useState<'saved' | 'saving' | 'unsaved' | 'error'>('saved')
  const vpHost = useRef<HTMLDivElement>(null)
  const vp = useRef<DesignViewport | null>(null)
  const planRef = useRef<SVGSVGElement>(null)
  const docRef = useRef<DesignDoc | null>(null)
  docRef.current = doc

  // Load
  useEffect(() => {
    call('tools.project', projectId).then(
      (p) => {
        setDoc(p.data as DesignDoc)
        setMeta({ name: p.name, revision: p.revision })
        void call('tools.event', 'design3d', 'opened', p.name, projectId)
      },
      (e) => toast(errText(e), 'error')
    )
  }, [projectId])
  // Viewport lifecycle
  useEffect(() => {
    if (!vpHost.current || !doc || view === 'plan' || vp.current) return
    vp.current = new DesignViewport(vpHost.current, {
      onPick: (id, add) => setSel((s) => (!id ? (add ? s : []) : add ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : [id])),
      onTransform: (id, t) => change({ op: 'update_object', id, patch: t }),
      onWalkExit: () => setView('3d'),
      loadAsset: async (aid) => {
        try {
          const a = await call('tools.assetData', aid)
          return { base64: a.base64, ext: a.asset.ext }
        } catch {
          return null
        }
      }
    })
    vp.current.setDoc(doc, { view: view as ViewMode, floor, ortho, selection: sel, snap, gizmo, showRoof: roof })
    return () => {
      vp.current?.dispose()
      vp.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!doc, view === 'plan'])
  useEffect(() => {
    if (doc && vp.current) vp.current.setDoc(doc, { view: view as ViewMode, floor, ortho, selection: sel, snap, gizmo, showRoof: roof })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc])
  useEffect(() => vp.current?.setOpts({ view: view === 'plan' ? '3d' : view, floor, ortho, selection: sel, snap, gizmo, showRoof: roof }), [view, floor, ortho, sel, snap, gizmo, roof])
  // Live AI context: which project, view and selection are open.
  useEffect(() => {
    void call('tools.setContext', { tool: 'design3d', projectId, selection: sel, view }).catch(() => undefined)
  }, [projectId, sel, view])
  useEffect(() => () => void call('tools.setContext', null).catch(() => undefined), [])

  // Autosave (debounced) + thumbnail
  const saveTimer = useRef<NodeJS.Timeout | null>(null)
  const save = useCallback(async (manual = false, label?: string) => {
    const d = docRef.current
    if (!d) return
    setStatus('saving')
    try {
      const thumb = vp.current ? vp.current.thumbnail() : undefined
      const r = await call('tools.saveProject', projectId, { data: d, manual, label, thumbnail: thumb })
      setMeta((m) => (m ? { ...m, revision: r.revision } : m))
      setStatus('saved')
      if (manual) toast('Saved.', 'info')
    } catch (e) {
      setStatus('error')
      toast(errText(e), 'error')
    }
  }, [projectId])
  const schedule = () => {
    setStatus('unsaved')
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => void save(false), 1800)
  }
  useEffect(() => () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current)
      void save(false)
    }
  }, [save])

  // Edits (all through validated operations, with undo)
  const commit = (next: DesignDoc) => {
    if (!docRef.current) return
    hist.current.past.push(docRef.current)
    if (hist.current.past.length > 150) hist.current.past.shift()
    hist.current.future = []
    setDoc(next)
    schedule()
  }
  const change = (...ops: Op[]) => {
    const d = docRef.current
    if (!d) return false
    try {
      commit(applyAll(d, ops))
      return true
    } catch (e) {
      toast(errText(e), 'error')
      return false
    }
  }
  const undo = () => {
    const p = hist.current.past.pop()
    if (!p || !docRef.current) return
    hist.current.future.push(docRef.current)
    setDoc(p)
    schedule()
  }
  const redo = () => {
    const f = hist.current.future.pop()
    if (!f || !docRef.current) return
    hist.current.past.push(docRef.current)
    setDoc(f)
    schedule()
  }
  // Changes made by JARVIS from the chat arrive as operations on this project.
  useEffect(() => window.jarvis.on((e) => {
    const ev = e as unknown as { type: string; projectId: number; ops?: Op[]; result?: Assist; request?: string }
    if (ev.type === 'tools-design-ops' && ev.projectId === projectId && ev.ops) {
      void call('tools.project', projectId).then((p) => (hist.current.past.push(docRef.current!), setDoc(p.data as DesignDoc), setMeta({ name: p.name, revision: p.revision })))
    }
    if (ev.type === 'tools-design-proposal' && ev.projectId === projectId && ev.result) {
      setAssistOpen(true)
      setProposal({ request: ev.request ?? '', r: ev.result })
    }
  }), [projectId])
  const [proposal, setProposal] = useState<{ request: string; r: Assist } | null>(null)

  const selected = useMemo(() => {
    if (!doc) return { objs: [] as Obj[], rooms: [] as (Room & { floor: number })[] }
    return { objs: doc.objects.filter((o) => sel.includes(o.id)), rooms: doc.floors.flatMap((f, fi) => f.rooms.filter((r) => sel.includes(r.id)).map((r) => ({ ...r, floor: fi }))) }
  }, [doc, sel])

  // Keyboard
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') (e.preventDefault(), e.shiftKey ? redo() : undo())
      else if (mod && e.key.toLowerCase() === 's') (e.preventDefault(), void save(true))
      else if (mod && e.key.toLowerCase() === 'd' && sel.length) (e.preventDefault(), change({ op: 'duplicate', ids: selected.objs.map((o) => o.id) }))
      else if (mod && e.key.toLowerCase() === 'g') (e.preventDefault(), e.shiftKey ? groupOff() : groupOn())
      else if ((e.key === 'Backspace' || e.key === 'Delete') && sel.length) (e.preventDefault(), del())
      else if (view !== 'walk' && !mod && e.key === 'w') setGizmo('translate')
      else if (view !== 'walk' && !mod && e.key === 'e') setGizmo('rotate')
      else if (view !== 'walk' && !mod && e.key === 'r') setGizmo('scale')
      else if (e.key === 'f' && sel[0]) vp.current?.focus(sel[0])
      else if (e.key === 'Escape') setSel([])
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })
  const del = () => {
    const ops: Op[] = [...selected.objs.map((o) => ({ op: 'remove_object' as const, id: o.id })), ...selected.rooms.map((r) => ({ op: 'remove_room' as const, id: r.id }))]
    if (selected.rooms.length && !confirm(`Remove ${selected.rooms.map((r) => r.name).join(', ')} (and the furniture inside)?`)) return
    if (change(...ops)) setSel([])
  }
  const groupOn = () => selected.objs.length >= 2 && change({ op: 'group', ids: selected.objs.map((o) => o.id) })
  const groupOff = () => {
    const g = new Set(selected.objs.map((o) => o.groupId).filter(Boolean) as string[])
    if (g.size) change(...[...g].map((groupId) => ({ op: 'ungroup' as const, groupId })))
  }
  const selectGroup = (id: string) => {
    const o = doc?.objects.find((x) => x.id === id)
    if (o?.groupId) setSel(doc!.objects.filter((x) => x.groupId === o.groupId).map((x) => x.id))
  }

  // Library: add / drop
  const addAt = (catalog: string, x?: number, z?: number) => {
    const d = docRef.current
    if (!d) return
    const room = d.floors[floor]?.rooms[0]
    const op: Op = { op: 'add_object', catalog, floor, x: x ?? (room ? room.x + room.w / 2 : 0), z: z ?? (room ? room.z + room.d / 2 : 0) }
    const next = apply(d, op)
    commit(next)
    setSel([next.objects[next.objects.length - 1].id])
  }
  const onDrop = (e: React.DragEvent) => {
    const cat = e.dataTransfer.getData('text/x-jarvis-object')
    const asset = e.dataTransfer.getData('text/x-jarvis-asset')
    const p = vp.current?.groundPoint(e.clientX, e.clientY)
    if (cat) addAt(cat, p?.x, p?.z)
    if (asset) void placeAsset(Number(asset), p?.x, p?.z)
  }
  const placeAsset = async (aid: number, x?: number, z?: number) => {
    try {
      const a = await call('tools.assetData', aid)
      if (a.asset.kind !== 'model') {
        toast('Textures are applied from the Materials tab; drag a 3D model here.', 'info')
        return
      }
      const s = await modelSize(a.base64, a.asset.ext)
      const d = docRef.current!
      const next = apply(d, { op: 'add_object', catalog: 'imported', floor, x: x ?? 0, z: z ?? 0, w: s.w, d: s.d, h: s.h, name: a.asset.name, modelAssetId: aid })
      commit(next)
      setSel([next.objects[next.objects.length - 1].id])
    } catch (e) {
      toast(`Could not load that model: ${errText(e)}`, 'error')
    }
  }

  // Export
  const b64 = (u: Uint8Array) => {
    let s = ''
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
    return btoa(s)
  }
  const doExport = async (fmt: 'glb' | 'gltf' | 'obj' | 'stl' | 'png' | 'jpg' | 'jarvis3d' | 'pdf', onlySelection = false) => {
    if (!doc) return
    try {
      if (fmt === 'pdf') {
        const svg = planRef.current?.outerHTML
        if (!svg) return toast('Switch to the floor plan view to export it.', 'info')
        const m = measurements(doc)
        const rows = m.rooms.filter((r) => r.floor === floor).map((r) => `<tr><td>${esc(r.name)}</td><td>${r.w.toFixed(2)} × ${r.d.toFixed(2)} m</td><td>${r.area.toFixed(1)} m²</td></tr>`).join('')
        const html = `<html><head><meta charset="utf-8"><style>body{font-family:-apple-system,Helvetica;margin:24px;color:#111}svg{width:100%;height:auto;background:#0b1219}table{border-collapse:collapse;margin-top:12px;font-size:12px}td{border-bottom:1px solid #ddd;padding:3px 10px}</style></head><body><h2>${esc(doc.name)} — ${esc(doc.floors[floor].name)}</h2><p style="font-size:11px;color:#555">Conceptual floor plan from JARVIS 3D Design Studio. Not a construction drawing: dimensions are design intent, not surveyed or engineered.</p>${svg}<table>${rows}</table><p style="font-size:11px">Gross floor area (all floors): ${m.grossArea.toFixed(1)} m²</p></body></html>`
        const p = await call('app.exportPdf', html, `${doc.name} — ${doc.floors[floor].name} floor plan.pdf`)
        if (p) toast('Floor plan exported.', 'info')
        return
      }
      let data: string
      if (fmt === 'png' || fmt === 'jpg') {
        if (!vp.current) return toast('Switch to a 3D view to capture an image.', 'info')
        data = vp.current.screenshot(fmt === 'png' ? 'png' : 'jpeg', doc.env.preset === 'photo' ? 2 : 1).split(',')[1]
      } else if (fmt === 'jarvis3d') data = btoa(unescape(encodeURIComponent(JSON.stringify(doc))))
      else {
        if (!vp.current) return toast('Switch to a 3D view to export geometry.', 'info')
        data = b64(await vp.current.export(fmt, onlySelection ? selected.objs.map((o) => o.id) : undefined))
      }
      const p = await call('tools.saveExport', `${doc.name}${onlySelection ? ' (selection)' : ''}`, fmt, data)
      if (p) toast(`Exported to ${p}`, 'info')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  // Development self-test (preview surface only): exercises the real viewport, exporters and undo.
  useEffect(() => {
    if (!location.hash.includes('selftest') || !doc) return
    ;(window as unknown as { __selfTest?: () => Promise<unknown> }).__selfTest = async () => {
      const v = vp.current
      if (!v) return { error: 'no viewport' }
      const out: Record<string, unknown> = {}
      const glb = await v.export('glb')
      out.glb = { bytes: glb.length, magic: String.fromCharCode(...glb.slice(0, 4)) }
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
      const back = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, '')
      let meshes = 0
      back.scene.traverse((o) => ((o as { isMesh?: boolean }).isMesh ? meshes++ : 0))
      out.glbReimportMeshes = meshes
      const gltf = JSON.parse(new TextDecoder().decode(await v.export('gltf')))
      out.gltf = { version: gltf.asset?.version, nodes: gltf.nodes?.length, materials: gltf.materials?.length }
      const obj = new TextDecoder().decode(await v.export('obj'))
      out.obj = { vertices: (obj.match(/^v /gm) ?? []).length, faces: (obj.match(/^f /gm) ?? []).length }
      const stl = await v.export('stl')
      const tris = new DataView(stl.buffer, stl.byteOffset).getUint32(80, true)
      out.stl = { bytes: stl.length, triangles: tris, sizeOk: stl.length === 84 + 50 * tris }
      const png = v.screenshot('png')
      out.png = { prefix: png.slice(0, 22), length: png.length }
      const sofa = docRef.current!.objects[0]
      const before = JSON.stringify(docRef.current)
      change({ op: 'update_object', id: sofa.id, patch: { w: sofa.w + 1 } })
      await new Promise((r) => setTimeout(r, 50))
      out.edited = docRef.current!.objects[0].w === sofa.w + 1
      undo()
      await new Promise((r) => setTimeout(r, 50))
      out.undoRestored = JSON.stringify(docRef.current) === before
      return out
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!doc])
  if (!doc || !meta) return <div className="p-6 text-[13px] text-faint">Loading design…</div>
  const m = measurements(doc)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar
        name={meta.name}
        status={status}
        onBack={onBack}
        onRename={(n) => call('tools.saveProject', projectId, { name: n }).then(() => setMeta({ ...meta, name: n }))}
        onSave={() => save(true)}
        undo={undo}
        redo={redo}
        canUndo={hist.current.past.length > 0}
        canRedo={hist.current.future.length > 0}
        onExport={doExport}
        hasSelection={selected.objs.length > 0}
        projectId={projectId}
        onRestored={(d) => (hist.current.past.push(doc), setDoc(d))}
        screenshot={() => vp.current?.screenshot('png') ?? null}
        assist={() => setAssistOpen((x) => !x)}
      />
      <div className="flex min-h-0 flex-1">
        {left ? (
          <LeftPanel onHide={() => setLeft(false)} addAt={addAt} placeAsset={placeAsset} doc={doc} floor={floor} selected={selected} change={change} projectId={projectId} onTemplate={async (text) => {
            if (!confirm('Replace the current design with this template? (You can undo.)')) return
            const r = await call('tools.generate', text, { projectId }).catch((e) => (toast(errText(e), 'error'), null))
            if (r) (hist.current.past.push(doc), setDoc(r.project.data as DesignDoc), setFloor(0), setSel([]))
          }} />
        ) : (
          <button className="w-6 shrink-0 border-r border-white/[0.06] text-muted hover:text-accent" onClick={() => setLeft(true)} aria-label="Show library"><PanelLeftOpen size={14} className="mx-auto" /></button>
        )}
        <div className="relative min-w-0 flex-1" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
          {view === 'plan' ? (
            <div className="absolute inset-0">
              <Plan2D doc={doc} floor={floor} selection={sel} tool={planTool} svgRef={planRef} onSelect={(id, add) => setSel((s) => (!id ? [] : add ? [...s, id] : [id]))} onDrawRoom={(r) => {
                const type = (prompt('Room type (bedroom, bathroom, kitchen, living, dining, office, garage…):', 'room') ?? '').trim().toLowerCase().replace(/\s+/g, '_') as RoomType
                if (!type) return
                change({ op: 'add_room', floor, type: (Object.keys(ROOM_NAME) as RoomType[]).includes(type) ? type : 'room', x: r.x, z: r.z, w: r.w, d: r.d })
              }} onMoveRoom={(id, x, z) => change({ op: 'update_room', id, patch: { x, z } })} />
              <div className="absolute top-2 left-2 flex gap-1 rounded-sm bg-black/50 p-1">
                {(['select', 'draw', 'measure'] as PlanTool[]).map((t) => <button key={t} onClick={() => setPlanTool(t)} className={`rounded-sm px-2 py-1 text-[11px] capitalize ${planTool === t ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>{t === 'draw' ? 'Draw room' : t}</button>)}
              </div>
              <div className="absolute right-2 bottom-2 rounded-sm bg-black/50 px-2 py-1 text-[10.5px] text-faint">Conceptual plan — not a construction drawing</div>
            </div>
          ) : (
            <div ref={vpHost} className="absolute inset-0" />
          )}
          {view === 'walk' && <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-sm bg-black/60 px-3 py-1.5 text-[11.5px] text-ink">Walkthrough: mouse to look · W A S D to move · Shift to run · Esc to exit</div>}
          {view !== 'plan' && view !== 'walk' && (
            <div className="absolute top-2 left-2 flex gap-1 rounded-sm bg-black/50 p-1">
              <IconBtn on={gizmo === 'translate'} onClick={() => setGizmo('translate')} title="Move (W)"><Move size={13} /></IconBtn>
              <IconBtn on={gizmo === 'rotate'} onClick={() => setGizmo('rotate')} title="Rotate (E)"><RotateCw size={13} /></IconBtn>
              <IconBtn on={gizmo === 'scale'} onClick={() => setGizmo('scale')} title="Resize (R)"><Scaling size={13} /></IconBtn>
              <span className="mx-1 w-px bg-white/10" />
              <IconBtn on={snap} onClick={() => setSnap((x) => !x)} title="Grid snapping (10 cm, 15°)"><Magnet size={13} /></IconBtn>
              <IconBtn on={false} onClick={() => vp.current?.frame()} title="Frame all"><Maximize size={13} /></IconBtn>
              <IconBtn on={false} onClick={() => selected.objs.length && change({ op: 'duplicate', ids: selected.objs.map((o) => o.id) })} title="Duplicate (⌘D)"><Copy size={13} /></IconBtn>
              <IconBtn on={false} onClick={groupOn} title="Group (⌘G)"><GroupIcon size={13} /></IconBtn>
              <IconBtn on={false} onClick={groupOff} title="Ungroup (⇧⌘G)"><Ungroup size={13} /></IconBtn>
              <IconBtn on={false} onClick={del} title="Delete (⌫)"><Trash2 size={13} /></IconBtn>
            </div>
          )}
          {assistOpen && <Assistant projectId={projectId} doc={doc} sel={sel} change={change} proposal={proposal} setProposal={setProposal} onClose={() => setAssistOpen(false)} />}
        </div>
        {right ? (
          <RightPanel doc={doc} selected={selected} change={change} onHide={() => setRight(false)} select={setSel} selectGroup={selectGroup} floor={floor} setFloor={setFloor} />
        ) : (
          <button className="w-6 shrink-0 border-l border-white/[0.06] text-muted hover:text-accent" onClick={() => setRight(true)} aria-label="Show properties"><PanelRightOpen size={14} className="mx-auto" /></button>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-white/[0.06] px-3 py-1.5 text-[11.5px]">
        <div className="flex rounded-sm border border-white/10" role="radiogroup" aria-label="View">
          {(
            [
              ['plan', 'Floor plan', <Grid3x3 key="p" size={12} />],
              ['3d', '3D', <Box key="3" size={12} />],
              ['interior', 'Interior', <Eye key="i" size={12} />],
              ['exterior', 'Exterior', <Boxes key="e" size={12} />],
              ['walk', 'Walkthrough', <Footprints key="w" size={12} />]
            ] as const
          ).map(([v, label, icon]) => (
            <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)} className={`flex items-center gap-1 px-2 py-1 ${view === v ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>{icon}{label}</button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-muted"><Layers size={12} />
          <select className="hud-input !py-0.5 !text-[11.5px]" value={floor} onChange={(e) => setFloor(Number(e.target.value))} aria-label="Active floor">
            {doc.floors.map((f, i) => <option key={f.id} value={i}>{f.name}</option>)}
          </select>
        </label>
        {view !== 'plan' && view !== 'walk' && <label className="flex items-center gap-1 text-muted"><input type="checkbox" checked={ortho} onChange={(e) => setOrtho(e.target.checked)} /> Orthographic</label>}
        {view === '3d' && <label className="flex items-center gap-1 text-muted"><input type="checkbox" checked={roof} onChange={(e) => setRoof(e.target.checked)} /> Roof</label>}
        <label className="flex items-center gap-1 text-muted">Quality
          <select className="hud-input !py-0.5 !text-[11.5px]" value={doc.env.preset} onChange={(e) => change({ op: 'set_env', preset: e.target.value as DesignDoc['env']['preset'] })} title="Real-time rendering presets (not path-traced)">
            <option value="draft">Draft</option><option value="standard">Standard</option><option value="high">High quality</option><option value="photo">Photorealistic*</option>
          </select>
        </label>
        <label className="flex items-center gap-1 text-muted"><Lightbulb size={12} /> {String(Math.floor(doc.env.time)).padStart(2, '0')}:{doc.env.time % 1 ? '30' : '00'}
          <input type="range" min={0} max={24} step={0.5} value={doc.env.time} onChange={(e) => setDoc({ ...doc, env: { ...doc.env, time: Number(e.target.value) } })} onPointerUp={(e) => change({ op: 'set_env', time: Number((e.target as HTMLInputElement).value) })} className="w-24" aria-label="Time of day" />
        </label>
        <label className="flex items-center gap-1 text-muted">Warmth
          <input type="range" min={0} max={1} step={0.05} value={doc.env.warmth} onChange={(e) => setDoc({ ...doc, env: { ...doc.env, warmth: Number(e.target.value) } })} onPointerUp={(e) => change({ op: 'set_env', warmth: Number((e.target as HTMLInputElement).value) })} className="w-20" aria-label="Light warmth" />
        </label>
        <span className="ml-auto text-faint"><Ruler size={11} className="inline" /> {m.rooms.length} rooms · {Math.round(m.grossArea)} m² gross · {doc.objects.length} objects{doc.env.preset === 'photo' ? ' · *real-time approximation' : ''}</span>
        {!left && <button onClick={() => setLeft(true)} className="text-muted hover:text-accent"><PanelLeftOpen size={13} /></button>}
      </div>
    </div>
  )
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
function IconBtn({ on, onClick, title, children }: { on: boolean; onClick: () => void; title: string; children: ReactNode }) {
  return <button onClick={onClick} title={title} aria-label={title} aria-pressed={on} className={`rounded-sm p-1.5 ${on ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>{children}</button>
}

// ---------------------------------------------------------------- top bar

function TopBar(p: { name: string; status: string; onBack: () => void; onRename: (n: string) => void; onSave: () => void; undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; onExport: (f: 'glb' | 'gltf' | 'obj' | 'stl' | 'png' | 'jpg' | 'jarvis3d' | 'pdf', sel?: boolean) => void; hasSelection: boolean; projectId: number; onRestored: (d: DesignDoc) => void; screenshot: () => string | null; assist: () => void }) {
  const [menu, setMenu] = useState<'export' | 'versions' | 'video' | null>(null)
  const [versions, setVersions] = useState<{ id: number; revision: number; label: string; createdAt: string }[]>([])
  const [videos, setVideos] = useState<{ id: number; name: string }[]>([])
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.06] px-3 py-1.5">
      <button className="hud-btn flex items-center gap-1 !px-2" onClick={p.onBack} title="Back to Tools"><ArrowLeft size={13} /> Tools</button>
      <Box size={15} className="text-accent" />
      <input className="w-64 bg-transparent font-display text-[12px] tracking-[0.12em] text-accent uppercase outline-none focus:bg-white/5" defaultValue={p.name} onBlur={(e) => e.target.value.trim() && e.target.value !== p.name && p.onRename(e.target.value.trim())} aria-label="Project name" />
      <span className={`text-[10.5px] ${p.status === 'error' ? 'text-crimson' : 'text-faint'}`}>{p.status === 'saving' ? 'Saving…' : p.status === 'unsaved' ? 'Unsaved changes' : p.status === 'error' ? 'Save failed' : 'All changes saved'}</span>
      <div className="ml-auto flex items-center gap-1">
        <button className="hud-btn !px-2" onClick={p.undo} disabled={!p.canUndo} title="Undo (⌘Z)" aria-label="Undo"><Undo2 size={13} /></button>
        <button className="hud-btn !px-2" onClick={p.redo} disabled={!p.canRedo} title="Redo (⇧⌘Z)" aria-label="Redo"><Redo2 size={13} /></button>
        <button className="hud-btn flex items-center gap-1 !px-2" onClick={p.onSave} title="Save a version (⌘S)"><Save size={13} /> Save</button>
        <div className="relative">
          <button className="hud-btn flex items-center gap-1 !px-2" onClick={async () => (setVersions(await call('tools.versions', p.projectId)), setMenu(menu === 'versions' ? null : 'versions'))}><History size={13} /> Versions</button>
          {menu === 'versions' && (
            <Menu onClose={() => setMenu(null)}>
              {versions.map((v) => (
                <button key={v.id} className="block w-full px-3 py-1.5 text-left text-[12px] hover:bg-white/5" onClick={async () => {
                  if (!confirm(`Restore “${v.label}” (revision ${v.revision})? The current state stays in the history.`)) return
                  const r = await call('tools.restoreVersion', p.projectId, v.id)
                  p.onRestored(r.data as DesignDoc)
                  setMenu(null)
                }}>{v.label} <span className="text-faint">· r{v.revision} · {new Date(v.createdAt).toLocaleString()}</span></button>
              ))}
            </Menu>
          )}
        </div>
        <div className="relative">
          <button className="hud-btn flex items-center gap-1 !px-2" onClick={() => setMenu(menu === 'export' ? null : 'export')}><Download size={13} /> Export</button>
          {menu === 'export' && (
            <Menu onClose={() => setMenu(null)}>
              {([['glb', 'Scene as GLB (glTF binary)'], ['gltf', 'Scene as glTF'], ['obj', 'Scene as OBJ'], ['stl', 'Scene as STL'], ['png', 'Screenshot (PNG)'], ['jpg', 'Render (JPEG)'], ['pdf', 'Floor plan (PDF)'], ['jarvis3d', 'Project file (.jarvis3d)']] as const).map(([f, l]) => <button key={f} className="block w-full px-3 py-1.5 text-left text-[12px] hover:bg-white/5" onClick={() => (setMenu(null), p.onExport(f))}>{l}</button>)}
              {p.hasSelection && <button className="block w-full border-t border-white/5 px-3 py-1.5 text-left text-[12px] hover:bg-white/5" onClick={() => (setMenu(null), p.onExport('glb', true))}>Selected objects (GLB)</button>}
              <div className="border-t border-white/5 px-3 py-1.5 text-[10.5px] text-faint">FBX export is not available (three.js has no FBX writer); use GLB.</div>
            </Menu>
          )}
        </div>
        <div className="relative">
          <button className="hud-btn flex items-center gap-1 !px-2" title="Send a render to a Video Creation Studio project" onClick={async () => (setVideos((await call('tools.projects', { tool: 'video' })).map((x) => ({ id: x.id, name: x.name }))), setMenu(menu === 'video' ? null : 'video'))}><Video size={13} /></button>
          {menu === 'video' && (
            <Menu onClose={() => setMenu(null)}>
              <div className="px-3 py-1.5 text-[11px] text-faint">Send the current view to a video project:</div>
              {!videos.length && <div className="px-3 py-1.5 text-[12px] text-muted">No video projects yet — create one in the Video Creation Studio.</div>}
              {videos.map((v) => <button key={v.id} className="flex w-full items-center gap-1 px-3 py-1.5 text-left text-[12px] hover:bg-white/5" onClick={async () => {
                const png = p.screenshot()
                if (!png) return toast('Switch to a 3D view first.', 'info')
                await call('tools.sendToVideo', v.id, png, `${p.name} render`).then(() => toast(`Sent to “${v.name}”.`, 'info'), (e) => toast(errText(e), 'error'))
                setMenu(null)
              }}><Send size={11} /> {v.name}</button>)}
            </Menu>
          )}
        </div>
        <button className="hud-btn primary flex items-center gap-1 !px-2" onClick={p.assist}><Sparkles size={13} /> Assistant</button>
      </div>
    </div>
  )
}
function Menu({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div className="hud-panel absolute top-9 right-0 z-50 max-h-80 w-72 overflow-y-auto py-1 scroll-thin">{children}</div>
    </>
  )
}

// ---------------------------------------------------------------- left panel

function LeftPanel({ onHide, addAt, placeAsset, doc, floor, selected, change, projectId, onTemplate }: { onHide: () => void; addAt: (c: string) => void; placeAsset: (id: number) => void; doc: DesignDoc; floor: number; selected: { objs: Obj[]; rooms: (Room & { floor: number })[] }; change: (...o: Op[]) => boolean; projectId: number; onTemplate: (text: string) => void }) {
  const [tab, setTab] = useState<'objects' | 'templates' | 'materials' | 'assets'>('objects')
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<ObjCategory | ''>('')
  const [assets, setAssets] = useState<Awaited<ReturnType<typeof window.jarvis.call<'tools.assets'>>>>([])
  useEffect(() => void (tab === 'assets' && call('tools.assets').then(setAssets)), [tab])
  const cats = [...new Set(OBJECTS.filter((o) => o.id !== 'imported').map((o) => o.category))]
  const list = OBJECTS.filter((o) => o.id !== 'imported' && (!cat || o.category === cat) && (!q || o.name.toLowerCase().includes(q.toLowerCase())))
  const applyMat = (id: string, target: 'object' | 'floors' | 'walls' | 'exterior' | 'roof' | 'ground') => {
    if (target === 'object') {
      if (!selected.objs.length) return toast('Select an object first.', 'info')
      change(...selected.objs.map((o) => ({ op: 'update_object' as const, id: o.id, patch: { material: id } })))
    } else change({ op: 'set_materials', target, material: id, roomIds: target === 'floors' || target === 'walls' ? (selected.rooms.length ? selected.rooms.map((r) => r.id) : undefined) : undefined })
  }
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-white/[0.06]">
      <div className="flex items-center border-b border-white/[0.06]">
        {(['objects', 'templates', 'materials', 'assets'] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={`flex-1 py-1.5 text-[10.5px] tracking-[0.06em] uppercase ${tab === t ? 'text-accent shadow-[inset_0_-2px_0_rgba(var(--accent-rgb),0.8)]' : 'text-muted hover:text-ink'}`}>{t}</button>)}
        <button className="px-1.5 text-muted hover:text-accent" onClick={onHide} aria-label="Hide library"><PanelLeftClose size={13} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2 scroll-thin">
        {tab === 'objects' && (
          <>
            <input className="hud-input mb-1.5 w-full !py-1 !text-[12px]" placeholder="Search objects…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="hud-input mb-2 w-full !py-1 !text-[12px]" value={cat} onChange={(e) => setCat(e.target.value as ObjCategory)}>
              <option value="">All categories</option>
              {cats.map((c) => <option key={c}>{c}</option>)}
            </select>
            <div className="grid grid-cols-2 gap-1">
              {list.map((o) => (
                <button key={o.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/x-jarvis-object', o.id)} onClick={() => addAt(o.id)} className="rounded-sm border border-white/[0.07] p-1.5 text-left hover:border-[rgba(var(--accent-rgb),0.45)]" title={`${o.name} — ${o.size.map((x) => x.toFixed(2)).join(' × ')} m. Drag into the scene or click to add.`}>
                  <div className="h-6 w-6 rounded-sm" style={{ background: MATERIAL[o.material]?.color }} />
                  <div className="mt-1 truncate text-[11.5px] text-ink">{o.name}</div>
                  <div className="text-[10px] text-faint">{o.size[0]}×{o.size[1]}×{o.size[2]} m</div>
                </button>
              ))}
            </div>
            <p className="mt-2 text-[10px] text-faint">Procedural, conceptual models at real default sizes — not specific products. Import your own GLB/OBJ/STL/FBX in Assets.</p>
          </>
        )}
        {tab === 'templates' && (
          <div className="space-y-2">
            {[...new Set(TEMPLATES.map((t) => t.group))].map((g) => (
              <div key={g}>
                <div className="hud-label mb-1 !text-[9.5px]">{g}</div>
                {TEMPLATES.filter((t) => t.group === g).map((t) => <button key={t.name} className="block w-full rounded-sm px-2 py-1 text-left text-[12.5px] hover:bg-white/5" onClick={() => onTemplate(t.text)} title={t.text}>{t.name}</button>)}
              </div>
            ))}
            <div>
              <div className="hud-label mb-1 !text-[9.5px]">Add to this design</div>
              {(['bedroom', 'bathroom', 'kitchen', 'living', 'office', 'garage'] as RoomType[]).map((t) => <button key={t} className="block w-full rounded-sm px-2 py-1 text-left text-[12.5px] hover:bg-white/5" onClick={() => change({ op: 'add_room', floor, type: t, w: t === 'bathroom' ? 2.5 : t === 'garage' ? 6.4 : 4, d: t === 'bathroom' ? 3 : t === 'garage' ? 6 : 4 })}>+ {ROOM_NAME[t]}</button>)}
              {(['pool', 'patio', 'garden', 'driveway', 'fence', 'outdoor_kitchen', 'court', 'trees'] as const).map((f) => <button key={f} className="block w-full rounded-sm px-2 py-1 text-left text-[12.5px] hover:bg-white/5" onClick={() => change({ op: 'add_outdoor', feature: f })}>+ {f.replace('_', ' ')}</button>)}
              <button className="block w-full rounded-sm px-2 py-1 text-left text-[12.5px] hover:bg-white/5" onClick={() => change({ op: 'add_floor' })}>+ Floor above</button>
            </div>
          </div>
        )}
        {tab === 'materials' && (
          <>
            <p className="mb-2 text-[10.5px] text-faint">{selected.objs.length ? `Applies to ${selected.objs.length} selected object(s).` : selected.rooms.length ? `Floors/walls apply to ${selected.rooms.map((r) => r.name).join(', ')}.` : 'Select an object or room, or apply to the whole design.'}</p>
            {MATERIALS.map((mt) => (
              <div key={mt.id} className="flex items-center gap-2 border-b border-white/5 py-1">
                <span className="h-5 w-5 shrink-0 rounded-sm border border-white/10" style={{ background: mt.color, opacity: mt.opacity ?? 1 }} />
                <span className="min-w-0 flex-1 truncate text-[11.5px]">{mt.name}</span>
                <select className="hud-input !w-20 !py-0 !text-[10.5px]" value="" onChange={(e) => e.target.value && applyMat(mt.id, e.target.value as 'object')} aria-label={`Apply ${mt.name}`}>
                  <option value="">Apply…</option>
                  <option value="object">Selected object</option>
                  <option value="floors">Floors</option>
                  <option value="walls">Walls</option>
                  <option value="exterior">Exterior</option>
                  <option value="roof">Roof</option>
                  <option value="ground">Ground</option>
                </select>
              </div>
            ))}
          </>
        )}
        {tab === 'assets' && (
          <>
            <button className="hud-btn mb-2 flex w-full items-center justify-center gap-1 !text-[11px]" onClick={async () => {
              const r = await call('tools.importAsset', projectId).catch((e) => (toast(errText(e), 'error'), []))
              if (r.length) setAssets(await call('tools.assets'))
            }}><Upload size={12} /> Import model or texture</button>
            {!assets.length && <p className="text-[11.5px] text-muted">GLB, glTF, OBJ, STL and FBX models and PNG/JPEG textures you import are kept here for every tool.</p>}
            {assets.map((a) => (
              <div key={a.id} draggable={a.kind === 'model'} onDragStart={(e) => e.dataTransfer.setData('text/x-jarvis-asset', String(a.id))} className="flex items-center gap-2 border-b border-white/5 py-1.5 text-[12px]">
                <span className="w-12 text-[10px] text-faint uppercase">{a.ext}</span>
                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                {a.kind === 'model' && <button className="text-[11px] text-muted hover:text-accent" onClick={() => placeAsset(a.id)}>Place</button>}
              </div>
            ))}
          </>
        )}
      </div>
      <div className="border-t border-white/[0.06] p-2 text-[10.5px] text-faint">{doc.floors[floor]?.name} · elevation {floorElevation(doc, floor).toFixed(2)} m</div>
    </aside>
  )
}

// ---------------------------------------------------------------- right panel

function RightPanel({ doc, selected, change, onHide, select, selectGroup, floor, setFloor }: { doc: DesignDoc; selected: { objs: Obj[]; rooms: (Room & { floor: number })[] }; change: (...o: Op[]) => boolean; onHide: () => void; select: (s: string[]) => void; selectGroup: (id: string) => void; floor: number; setFloor: (f: number) => void }) {
  const [tab, setTab] = useState<'properties' | 'scene' | 'estimate'>('properties')
  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-white/[0.06]">
      <div className="flex items-center border-b border-white/[0.06]">
        {(['properties', 'scene', 'estimate'] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={`flex-1 py-1.5 text-[10.5px] tracking-[0.06em] uppercase ${tab === t ? 'text-accent shadow-[inset_0_-2px_0_rgba(var(--accent-rgb),0.8)]' : 'text-muted hover:text-ink'}`}>{t}</button>)}
        <button className="px-1.5 text-muted hover:text-accent" onClick={onHide} aria-label="Hide panel"><PanelRightClose size={13} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5 scroll-thin">
        {tab === 'properties' && <Properties doc={doc} selected={selected} change={change} selectGroup={selectGroup} />}
        {tab === 'scene' && <SceneTree doc={doc} select={select} floor={floor} setFloor={setFloor} selected={[...selected.objs.map((o) => o.id), ...selected.rooms.map((r) => r.id)]} change={change} />}
        {tab === 'estimate' && <EstimateView doc={doc} change={change} />}
      </div>
    </aside>
  )
}

function Num({ label, value, onCommit, step = 0.05, suffix = 'm' }: { label: string; value: number; onCommit: (v: number) => void; step?: number; suffix?: string }) {
  const [v, setV] = useState(String(value))
  useEffect(() => setV(String(Math.round(value * 1000) / 1000)), [value])
  return (
    <label className="block text-[11px] text-faint">
      {label}
      <div className="flex items-center gap-1">
        <input type="number" step={step} className="hud-input w-full !py-0.5 !text-[12px]" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => Number.isFinite(Number(v)) && Number(v) !== value && onCommit(Number(v))} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        <span className="text-[10px]">{suffix}</span>
      </div>
    </label>
  )
}

function Properties({ doc, selected, change, selectGroup }: { doc: DesignDoc; selected: { objs: Obj[]; rooms: (Room & { floor: number })[] }; change: (...o: Op[]) => boolean; selectGroup: (id: string) => void }) {
  if (selected.objs.length === 1) {
    const o = selected.objs[0]
    const up = (patch: Partial<Obj>) => change({ op: 'update_object', id: o.id, patch })
    return (
      <div className="space-y-2">
        <input className="hud-input w-full !py-1 !text-[13px]" defaultValue={o.name} key={o.id} onBlur={(e) => e.target.value !== o.name && up({ name: e.target.value })} aria-label="Name" />
        <div className="text-[10.5px] text-faint">{OBJECT[o.catalog]?.category} · {OBJECT[o.catalog]?.name}{o.groupId ? <> · in a group <button className="text-accent" onClick={() => selectGroup(o.id)}>select group</button></> : ''}</div>
        <div className="grid grid-cols-3 gap-1.5"><Num label="Width" value={o.w} onCommit={(w) => up({ w })} /><Num label="Depth" value={o.d} onCommit={(d) => up({ d })} /><Num label="Height" value={o.h} onCommit={(h) => up({ h })} /></div>
        <div className="grid grid-cols-3 gap-1.5"><Num label="X" value={o.x} onCommit={(x) => up({ x })} /><Num label="Z" value={o.z} onCommit={(z) => up({ z })} /><Num label="Elevation" value={o.y} onCommit={(y) => up({ y })} /></div>
        <Num label="Rotation" value={Math.round((o.rotY * 180) / Math.PI)} step={15} suffix="°" onCommit={(deg) => up({ rotY: (deg * Math.PI) / 180 })} />
        <label className="block text-[11px] text-faint">Material
          <select className="hud-input w-full !py-0.5 !text-[12px]" value={o.material} onChange={(e) => up({ material: e.target.value })}>{MATERIALS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        </label>
        <label className="flex items-center gap-2 text-[11px] text-faint">Colour tint <input type="color" value={o.color ?? MATERIAL[o.material]?.color ?? '#ffffff'} onChange={(e) => up({ color: e.target.value })} /> {o.color && <button className="text-muted hover:text-accent" onClick={() => up({ color: undefined })}>clear</button>}</label>
        <label className="flex items-center gap-2 text-[11px] text-faint"><input type="checkbox" checked={!!o.locked} onChange={(e) => up({ locked: e.target.checked })} /> Locked</label>
        {OBJECT[o.catalog]?.price && <p className="text-[10.5px] text-faint">Typical price range (estimate): {OBJECT[o.catalog].price![0].toLocaleString()}–{OBJECT[o.catalog].price![1].toLocaleString()} CAD</p>}
      </div>
    )
  }
  if (selected.rooms.length === 1) {
    const r = selected.rooms[0]
    const up = (patch: Partial<Room>) => change({ op: 'update_room', id: r.id, patch })
    return (
      <div className="space-y-2">
        <input className="hud-input w-full !py-1 !text-[13px]" defaultValue={r.name} key={r.id} onBlur={(e) => e.target.value !== r.name && up({ name: e.target.value })} aria-label="Room name" />
        <label className="block text-[11px] text-faint">Type
          <select className="hud-input w-full !py-0.5 !text-[12px]" value={r.type} onChange={(e) => up({ type: e.target.value as RoomType })}>{(Object.keys(ROOM_NAME) as RoomType[]).map((t) => <option key={t} value={t}>{ROOM_NAME[t]}</option>)}</select>
        </label>
        <div className="grid grid-cols-2 gap-1.5"><Num label="Width" value={r.w} onCommit={(w) => up({ w })} step={0.1} /><Num label="Depth" value={r.d} onCommit={(d) => up({ d })} step={0.1} /><Num label="X" value={r.x} onCommit={(x) => up({ x })} step={0.1} /><Num label="Z" value={r.z} onCommit={(z) => up({ z })} step={0.1} /></div>
        <p className="text-[11.5px] text-muted">Area {roomArea(r).toFixed(1)} m² · ceiling {doc.floors[r.floor].height} m</p>
        <label className="block text-[11px] text-faint">Floor<select className="hud-input w-full !py-0.5 !text-[12px]" value={r.floorMaterial} onChange={(e) => up({ floorMaterial: e.target.value })}>{MATERIALS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        <label className="block text-[11px] text-faint">Walls<select className="hud-input w-full !py-0.5 !text-[12px]" value={r.wallMaterial} onChange={(e) => up({ wallMaterial: e.target.value })}>{MATERIALS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        <label className="flex items-center gap-2 text-[11px] text-faint"><input type="checkbox" checked={r.ceiling} onChange={(e) => up({ ceiling: e.target.checked })} /> Ceiling</label>
        <div className="flex flex-wrap gap-1">
          {(['n', 'e', 's', 'w'] as const).map((s) => <button key={s} className="hud-btn !py-0.5 !text-[10.5px]" onClick={() => change({ op: 'add_opening', roomId: r.id, side: s, kind: 'window' })}>+ window {s.toUpperCase()}</button>)}
          {(['n', 'e', 's', 'w'] as const).map((s) => <button key={`d${s}`} className="hud-btn !py-0.5 !text-[10.5px]" onClick={() => change({ op: 'add_opening', roomId: r.id, side: s, kind: 'door' })}>+ door {s.toUpperCase()}</button>)}
          <button className="hud-btn !py-0.5 !text-[10.5px]" onClick={() => change({ op: 'furnish_room', roomId: r.id })}>Furnish</button>
        </div>
      </div>
    )
  }
  if (selected.objs.length + selected.rooms.length > 1) return <p className="text-[12px] text-muted">{selected.objs.length + selected.rooms.length} items selected. ⌘G groups objects; ⌘D duplicates; ⌫ deletes.</p>
  return (
    <div className="space-y-2 text-[12px]">
      <div className="text-[13px] text-ink">{doc.name}</div>
      <label className="block text-[11px] text-faint">Style<select className="hud-input w-full !py-0.5 !text-[12px]" value={doc.style} onChange={(e) => change({ op: 'set_style', style: e.target.value })}>{['modern', 'luxury', 'rustic', 'industrial', 'scandinavian'].map((s) => <option key={s}>{s}</option>)}</select></label>
      <label className="block text-[11px] text-faint">Roof<select className="hud-input w-full !py-0.5 !text-[12px]" value={doc.roof.type} onChange={(e) => change({ op: 'set_roof', type: e.target.value as DesignDoc['roof']['type'] })}><option value="flat">Flat</option><option value="gable">Gable</option><option value="none">None</option></select></label>
      <label className="block text-[11px] text-faint">Exterior walls<select className="hud-input w-full !py-0.5 !text-[12px]" value={doc.exterior.wall} onChange={(e) => change({ op: 'set_materials', target: 'exterior', material: e.target.value })}>{MATERIALS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <p className="text-[11px] text-faint">Select an object or a room (click it in the viewport, the floor plan or the Scene tab) to edit it.</p>
    </div>
  )
}

function SceneTree({ doc, select, floor, setFloor, selected, change }: { doc: DesignDoc; select: (s: string[]) => void; floor: number; setFloor: (f: number) => void; selected: string[]; change: (...o: Op[]) => boolean }) {
  const inRoom = (o: Obj, r: Room) => o.x >= r.x && o.x <= r.x + r.w && o.z >= r.z && o.z <= r.z + r.d
  return (
    <div className="space-y-1 text-[12px]">
      {doc.floors.map((f, fi) => (
        <div key={f.id}>
          <button className={`flex w-full items-center gap-1 py-0.5 text-left ${fi === floor ? 'text-accent' : 'text-ink'}`} onClick={() => setFloor(fi)}><Layers size={11} /> {f.name}</button>
          {f.rooms.map((r) => (
            <div key={r.id} className="ml-3">
              <button className={`block w-full truncate py-0.5 text-left ${selected.includes(r.id) ? 'text-accent' : 'text-ink/85 hover:text-ink'}`} onClick={() => (setFloor(fi), select([r.id]))}>▸ {r.name} <span className="text-faint">{roomArea(r).toFixed(0)} m²</span></button>
              {doc.objects.filter((o) => o.floor === fi && inRoom(o, r)).map((o) => (
                <button key={o.id} className={`ml-3 block w-[calc(100%-0.75rem)] truncate py-[1px] text-left text-[11.5px] ${selected.includes(o.id) ? 'text-accent' : 'text-muted hover:text-ink'}`} onClick={(e) => select(e.shiftKey ? [...selected, o.id] : [o.id])}>· {o.name}{o.groupId ? ' ⧉' : ''}</button>
              ))}
            </div>
          ))}
        </div>
      ))}
      <div className="pt-1 text-faint">Outdoor</div>
      {doc.objects.filter((o) => o.floor < 0).map((o) => <button key={o.id} className={`ml-3 block truncate py-[1px] text-left text-[11.5px] ${selected.includes(o.id) ? 'text-accent' : 'text-muted hover:text-ink'}`} onClick={() => select([o.id])}>· {o.name}</button>)}
      {doc.groups.length > 0 && (
        <>
          <div className="pt-1 text-faint">Groups</div>
          {doc.groups.map((g) => (
            <div key={g.id} className="ml-3 flex items-center gap-1">
              <button className="flex-1 truncate text-left text-[11.5px] text-muted hover:text-ink" onClick={() => select(doc.objects.filter((o) => o.groupId === g.id).map((o) => o.id))}>⧉ {g.name}</button>
              <button className="text-[10.5px] text-faint hover:text-crimson" onClick={() => change({ op: 'ungroup', groupId: g.id })}>ungroup</button>
            </div>
          ))}
        </>
      )}
    </div>
  )
}

function EstimateView({ doc, change }: { doc: DesignDoc; change: (...o: Op[]) => boolean }) {
  const [quality, setQuality] = useState<'basic' | 'standard' | 'premium'>('standard')
  const e = useMemo(() => estimate(doc, quality), [doc, quality])
  const setRegion = (country: string, region: string) => change({ op: 'set_region', country, region })
  const groups = [...new Set(e.lines.map((l) => l.group))]
  const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 0 })
  return (
    <div className="space-y-2 text-[12px]">
      <div className="rounded-sm border border-amber/30 bg-amber/[0.05] px-2 py-1.5 text-[11px] text-amber">Rough planning estimate — not a quotation.</div>
      <div className="grid grid-cols-3 gap-1">
        <select className="hud-input !py-0.5 !text-[11px]" value={doc.region.country} onChange={(ev) => setRegion(ev.target.value, ev.target.value === 'CA' ? 'ON' : '')} aria-label="Country"><option value="CA">Canada</option><option value="US">United States</option><option value="GB">United Kingdom</option><option value="EU">Eurozone</option><option value="AU">Australia</option></select>
        {doc.region.country === 'CA' ? <select className="hud-input !py-0.5 !text-[11px]" value={doc.region.region} onChange={(ev) => setRegion('CA', ev.target.value)} aria-label="Province">{['ON', 'BC', 'AB', 'QC', 'MB', 'SK', 'NS', 'NB', 'NL', 'PE', 'YT', 'NT', 'NU'].map((p) => <option key={p}>{p}</option>)}</select> : <span />}
        <select className="hud-input !py-0.5 !text-[11px]" value={quality} onChange={(ev) => setQuality(ev.target.value as typeof quality)} aria-label="Quality"><option value="basic">Basic</option><option value="standard">Standard</option><option value="premium">Premium</option></select>
      </div>
      <div className="data text-[17px] text-ink">{fmt(e.total.low)} – {fmt(e.total.high)} <span className="text-[11px] text-faint">{e.currency}</span></div>
      {groups.map((g) => (
        <div key={g}>
          <div className="hud-label mt-1 !text-[9.5px]">{g}</div>
          {e.lines.filter((l) => l.group === g).map((l, i) => (
            <div key={i} className="flex justify-between gap-2 border-b border-white/5 py-0.5 text-[11px]">
              <span className="min-w-0 truncate" title={l.quantity}>{l.item} <span className="text-faint">· {l.quantity}</span></span>
              <span className="shrink-0 text-muted">{fmt(l.low)}–{fmt(l.high)}</span>
            </div>
          ))}
        </div>
      ))}
      <ul className="list-disc space-y-0.5 pl-4 text-[10.5px] text-faint">{e.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
    </div>
  )
}

// ---------------------------------------------------------------- assistant

function Assistant({ projectId, doc, sel, change, proposal, setProposal, onClose }: { projectId: number; doc: DesignDoc; sel: string[]; change: (...o: Op[]) => boolean; proposal: { request: string; r: Assist } | null; setProposal: (p: { request: string; r: Assist } | null) => void; onClose: () => void }) {
  const [msgs, setMsgs] = useState<{ role: 'user' | 'jarvis'; text: string; r?: Assist; applied?: boolean }[]>([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<{ base: DesignDoc; name: string } | null>(null)
  const ask = async (text: string) => {
    if (!text.trim() || busy) return
    setQ('')
    setMsgs((m) => [...m, { role: 'user', text }])
    setBusy(true)
    try {
      const r = await call('tools.assist', projectId, text, sel)
      let applied = false
      if (r.ops.length && !r.needsConfirmation) applied = change(...r.ops)
      setMsgs((m) => [...m, { role: 'jarvis', text: r.reply, r, applied }])
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const tryVariant = (ops: Op[], name: string) => {
    try {
      const base = preview?.base ?? doc
      change(...ops)
      setPreview({ base, name })
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className="absolute top-2 right-2 bottom-2 z-20 flex w-80 flex-col rounded-sm border border-[rgba(var(--accent-rgb),0.25)] bg-[rgba(6,12,19,0.94)] shadow-xl">
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-3 py-2">
        <Wand2 size={13} className="text-accent" />
        <span className="flex-1 font-display text-[10.5px] tracking-[0.14em] text-accent uppercase">Design assistant</span>
        <button className="text-[11px] text-muted hover:text-ink" onClick={onClose}>Close</button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5 scroll-thin">
        {!msgs.length && !proposal && (
          <div className="space-y-1.5 text-[12px] text-muted">
            <p>Ask JARVIS to change the actual scene. It knows what you have selected{sel.length ? ` (${sel.length} item${sel.length > 1 ? 's' : ''})` : ''}.</p>
            {['Make this room more modern', 'Replace the sofa with a larger one', 'Change the flooring to dark oak', 'Make the lighting warmer', 'Add a swimming pool to the backyard', 'Make the kitchen open-concept', 'Show me three different exterior designs', 'Critique this layout'].map((s) => <button key={s} className="block w-full rounded-sm border border-white/10 px-2 py-1 text-left text-[11.5px] hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-accent" onClick={() => ask(s)}>{s}</button>)}
          </div>
        )}
        {proposal && <Proposal p={proposal} onApply={() => (change(...proposal.r.ops), setProposal(null))} onDiscard={() => setProposal(null)} />}
        {msgs.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'ml-6 rounded-sm bg-accent-soft px-2 py-1.5 text-[12px] text-ink' : 'rounded-sm border border-white/[0.07] bg-black/20 px-2 py-1.5 text-[12px] text-ink/90'}>
            {m.role === 'jarvis' && <div className="mb-0.5 text-[10px] text-faint">{m.r?.source === 'ai' ? 'AI assistant' : 'Built-in rules'}{m.applied ? ' · applied to the scene' : ''}</div>}
            {m.text}
            {m.r && m.applied && m.r.preview.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px] text-muted">{m.r.preview.map((p, k) => <li key={k}>{p}</li>)}</ul>}
            {m.r?.needsConfirmation && <Proposal p={{ request: '', r: m.r }} onApply={() => (change(...m.r!.ops), setMsgs((x) => x.map((y, k) => (k === i ? { ...y, r: { ...y.r!, needsConfirmation: false }, applied: true } : y))))} onDiscard={() => setMsgs((x) => x.map((y, k) => (k === i ? { ...y, r: { ...y.r!, needsConfirmation: false, ops: [] } } : y)))} />}
            {m.r && m.r.variants.length > 0 && (
              <div className="mt-1.5 space-y-1">
                {m.r.variants.map((v) => <button key={v.name} className={`block w-full rounded-sm border px-2 py-1 text-left text-[11.5px] ${preview?.name === v.name ? 'border-[rgba(var(--accent-rgb),0.6)] text-accent' : 'border-white/10 hover:border-white/30'}`} onClick={() => tryVariant(v.ops, v.name)}>Preview: {v.name}</button>)}
                {preview && <div className="flex gap-1"><button className="hud-btn primary !py-0.5 !text-[11px]" onClick={() => setPreview(null)}>Keep “{preview.name}”</button></div>}
              </div>
            )}
            {m.r && m.r.suggestions.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px] text-amber">{m.r.suggestions.map((s, k) => <li key={k}>{s}</li>)}</ul>}
            {m.r && m.r.rejected.length > 0 && <div className="mt-1 text-[10.5px] text-faint">{m.r.rejected.join(' ')}</div>}
          </div>
        ))}
        {busy && <div className="text-[11.5px] text-faint">Thinking…</div>}
      </div>
      <form className="flex gap-1 border-t border-white/[0.06] p-2" onSubmit={(e) => (e.preventDefault(), void ask(q))}>
        <input className="hud-input flex-1 !py-1 !text-[12px]" placeholder="Describe a change…" value={q} onChange={(e) => setQ(e.target.value)} disabled={busy} aria-label="Request for the design assistant" />
        <button className="hud-btn primary !px-2" disabled={busy || !q.trim()} aria-label="Send"><Send size={12} /></button>
      </form>
    </div>
  )
}
function Proposal({ p, onApply, onDiscard }: { p: { request: string; r: Assist }; onApply: () => void; onDiscard: () => void }) {
  return (
    <div className="mt-1.5 rounded-sm border border-amber/40 bg-amber/[0.05] p-2 text-[11.5px]">
      <div className="mb-1 text-amber">Structural change — review before applying{p.request ? `: “${p.request}”` : ''}</div>
      <ul className="list-disc pl-4 text-ink/90">{p.r.preview.map((x, i) => <li key={i}>{x}</li>)}</ul>
      <div className="mt-1.5 flex gap-1"><button className="hud-btn primary !py-0.5 !text-[11px]" onClick={onApply}>Apply</button><button className="hud-btn !py-0.5 !text-[11px]" onClick={onDiscard}>Discard</button></div>
      <div className="mt-1 text-[10px] text-faint">You can undo after applying (⌘Z).</div>
    </div>
  )
}

