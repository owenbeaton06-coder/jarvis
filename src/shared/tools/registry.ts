// Tools — JARVIS's creation environment. One registry describes every tool; the dashboard, the
// project system and the Brain read it, so adding a tool is a registry entry plus its workspace.
// Tools that are not built yet are listed as planned, with no launch button.

export type ToolId = 'design3d' | 'video' | 'looks' | 'graphic' | 'product' | 'architecture' | 'presentation' | 'document'
export type ToolCategory = 'Design & 3D' | 'Video & Audio' | 'Graphics' | 'Documents' | 'Personal care'
export interface ToolDef {
  id: ToolId
  name: string
  description: string
  /** lucide icon name (the dashboard maps it). */
  icon: 'Box' | 'Clapperboard' | 'Sparkles' | 'Palette' | 'Package' | 'Building2' | 'Presentation' | 'FileText'
  category: ToolCategory
  status: 'available' | 'planned'
  /** Where projects are stored: the shared tool project system, or an existing JARVIS module. */
  projects: 'tools' | 'studio' | null
  imports: string[]
  exports: string[]
  permissions: string[]
  features: string[]
  /** Planned capabilities (shown, not launchable). */
  roadmap?: string[]
  /** Other tools this one can send work to. */
  connects?: ToolId[]
}

export const TOOLS: ToolDef[] = [
  {
    id: 'design3d',
    name: '3D Design Studio',
    description: 'Design rooms, homes, buildings, gardens and furniture in an editable 3D scene — describe it and JARVIS builds it, then refine everything by hand or by asking.',
    icon: 'Box',
    category: 'Design & 3D',
    status: 'available',
    projects: 'tools',
    imports: ['glb', 'gltf', 'obj', 'stl', 'fbx', 'png', 'jpg', 'jpeg'],
    exports: ['glb', 'gltf', 'obj', 'stl', 'png', 'jpg', 'pdf (floor plan)', 'jarvis3d (project)'],
    permissions: ['Files you choose to import or export', 'AI provider (optional: generation from descriptions, design assistant)'],
    features: ['Text-to-3D environments', 'Room and house templates', 'Floor-plan drawing', 'Image-reference generation', 'Gizmos, snapping, multi-select, groups, undo/redo', 'Floor plan, 3D, interior, exterior and walkthrough views', 'Materials, lighting and render presets', 'Cost and material estimates', 'AI design assistant'],
    connects: ['video', 'presentation']
  },
  {
    id: 'video',
    name: 'Video Creation Studio',
    description: 'Develop an idea into a script, storyboard and scenes, generate footage with your providers, and edit on a multi-track timeline (JARVIS’s Video Creation Centre).',
    icon: 'Clapperboard',
    category: 'Video & Audio',
    status: 'available',
    projects: 'studio',
    imports: ['mp4', 'mov', 'png', 'jpg', 'wav', 'mp3', 'm4a'],
    exports: ['mp4 (720p–4K, 16:9 / 9:16 / 1:1 / 4:5)'],
    permissions: ['Video/image/voice provider keys (Runway, Gemini, OpenAI, ElevenLabs) — stored in the Keychain'],
    features: ['Idea → concept → script → storyboard', 'Provider-independent generation with spending limits', 'Multi-track timeline, transitions, captions', 'Audio studio and voiceover', 'Native rendering']
  },
  {
    id: 'looks',
    name: 'Looksmaxxing Intelligence',
    description: 'Personal presentation and care: guided camera analysis and face-shape estimates for styling, hairstyles and barber instructions, skincare and ingredient checks, grooming and wellness routines, and your wardrobe and outfits. Never scores or judges appearance.',
    icon: 'Sparkles',
    category: 'Personal care',
    status: 'available',
    projects: null,
    imports: ['jpg', 'png', 'heic', 'webp'],
    exports: [],
    permissions: ['Camera (only while you use Camera Analysis)', 'AI provider with vision and OpenAI Images — optional, only with your consent per use'],
    features: ['Camera analysis with live on-device guidance', 'Face-shape estimate for hairstyles and eyewear', 'Hairstyle suggestions, barber instructions and simulated previews', 'Skin observation and ingredient analysis', 'Grooming, skincare and wellness routines', 'Digital wardrobe and outfit ideas', 'Private, encrypted, expiring photos']
  },
  { id: 'graphic', name: 'Graphic Design Studio', description: 'Logos, posters, social graphics, branding and infographics.', icon: 'Palette', category: 'Graphics', status: 'planned', projects: null, imports: [], exports: [], permissions: [], features: [], roadmap: ['Logos', 'Posters', 'Social media graphics', 'Branding', 'Illustrations', 'Infographics', 'Marketing materials'] },
  { id: 'product', name: 'Product Design Studio', description: 'Product concepts, 3D modelling, materials and renders.', icon: 'Package', category: 'Design & 3D', status: 'planned', projects: null, imports: [], exports: [], permissions: [], features: [], roadmap: ['Product concepts', '3D object modelling', 'Product visualization', 'Prototype concepts', 'Material selection', 'Product rendering'] },
  { id: 'architecture', name: 'Architecture Studio', description: 'Advanced floor plans, site layouts and building comparisons. Basic architecture already lives in the 3D Design Studio.', icon: 'Building2', category: 'Design & 3D', status: 'planned', projects: null, imports: [], exports: [], permissions: [], features: [], roadmap: ['Advanced floor plans', 'Building visualization', 'Site layouts', 'Structural concept visualization', 'Building comparisons'] },
  { id: 'presentation', name: 'Presentation Studio', description: 'AI-generated, editable slide decks with charts and diagrams.', icon: 'Presentation', category: 'Documents', status: 'planned', projects: null, imports: [], exports: [], permissions: [], features: [], roadmap: ['AI-generated slide decks', 'Editable presentations', 'Charts', 'Diagrams', 'Templates', 'Presentation export'] },
  { id: 'document', name: 'Document Studio', description: 'Reports, proposals and research documents with professional formatting.', icon: 'FileText', category: 'Documents', status: 'planned', projects: null, imports: [], exports: [], permissions: [], features: [], roadmap: ['Reports', 'Proposals', 'Research documents', 'Professional formatting', 'PDF and document exports'] }
]
export const TOOL = Object.fromEntries(TOOLS.map((t) => [t.id, t])) as Record<ToolId, ToolDef>

export interface ToolProjectSummary {
  id: number
  tool: ToolId
  name: string
  description: string
  thumbnail: string | null
  revision: number
  archived: boolean
  createdAt: string
  updatedAt: string
}
export interface ToolProject extends ToolProjectSummary {
  data: unknown
}
export interface ToolAsset {
  id: number
  kind: 'model' | 'texture' | 'image' | 'font' | 'document' | 'other'
  name: string
  ext: string
  mime: string
  bytes: number
  source: string
  projectId: number | null
  createdAt: string
}
export interface ToolsDashboard {
  tools: (ToolDef & { favorite: boolean; uses: number; lastUsed: string | null })[]
  recentProjects: (ToolProjectSummary & { toolName: string })[]
  activity: { at: string; tool: ToolId; projectId: number | null; kind: string; detail: string }[]
  recommended: { tool: ToolId; why: string }[]
}
