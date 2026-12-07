// LOOKSMAXXING INTELLIGENCE (personal presentation and care): shared view types.
import type { FaceShape, FaceShapeEstimate } from './faceShape'
import type { HairLength, HairTexture, RoutineArea } from './catalog'
import type { Category, Formality } from './wardrobe'
import type { IngredientReport } from './ingredients'

/** Things the user chose to tell JARVIS (all optional). */
export interface LooksProfile {
  hairTexture: HairTexture | null
  hairLength: HairLength | null
  maintenance: 'low' | 'medium' | 'high' | null
  styles: string[] // e.g. minimal, classic, streetwear
  skinType: 'dry' | 'oily' | 'combination' | 'normal' | 'sensitive' | null
  sensitivities: string[] // ingredients the user wants flagged
  budget: 'low' | 'medium' | 'high' | null
  faceShape: FaceShape | null // only if the user chose to keep an estimate
  /** How long photos are kept unless the user saves them: minutes. */
  photoRetentionMin: number
}

export type CloudPurpose = 'hair-analysis' | 'skin-observation' | 'hairstyle-preview' | 'wardrobe-tagging' | 'hairstyle-reference'
export const PURPOSE_TEXT: Record<CloudPurpose, string> = {
  'hair-analysis': 'Describe your current hairstyle and hair characteristics from a photo',
  'skin-observation': 'Describe general visible skin characteristics from a photo (no diagnosis)',
  'hairstyle-preview': 'Generate a simulated preview of a hairstyle on your photo',
  'wardrobe-tagging': 'Describe a clothing item from its photo',
  'hairstyle-reference': 'Describe a hairstyle in an inspiration photo'
}

export interface Consent {
  id: number
  purpose: CloudPurpose
  scope: 'once' | 'always'
  provider: string
  grantedAt: string
  revokedAt: string | null
}

export type ImageKind = 'front' | 'left' | 'right' | 'reference' | 'hairstyle' | 'wardrobe' | 'label' | 'preview'
export interface LooksImage {
  id: number
  kind: ImageKind
  width: number
  height: number
  /** Saved permanently by the user (otherwise deleted when it expires). */
  kept: boolean
  expiresAt: string | null
  note: string
  createdAt: string
}

export interface Analysis {
  id: number
  kind: 'face-shape' | 'hair' | 'skin' | 'hairstyle-reference' | 'label' | 'preview' | 'wardrobe'
  imageId: number | null
  processing: 'local' | 'cloud'
  provider: string | null
  summary: string
  data: unknown
  createdAt: string
}

export interface FaceShapeResult {
  ok: boolean
  problem?: string
  estimate?: FaceShapeEstimate
  hairstyles?: { key: string; name: string; reasons: string[] }[]
  eyewear?: { frames: string[]; why: string }
}

export interface Routine {
  id: number
  area: RoutineArea
  name: string
  steps: string[]
  habitId: number | null
  frequency: string
  reminder: string | null
  doneToday: boolean
  streak: number
  rate30: number | null
  archived: boolean
}

export interface SavedHairstyle {
  id: number
  name: string
  catalogKey: string | null
  imageId: number | null
  url: string | null
  notes: string
  createdAt: string
}

export interface WardrobeView {
  id: number
  name: string
  category: Category
  colors: string[]
  colorNames: string[]
  formality: Formality
  season: 'all' | 'warm' | 'cold'
  pattern: 'solid' | 'striped' | 'checked' | 'printed' | 'other'
  imageId: number | null
  notes: string
}

export interface OutfitView {
  id: number
  name: string
  itemIds: number[]
  occasion: string
  notes: string
  createdAt: string
}

export interface ProductView {
  id: number
  name: string
  brand: string
  category: string
  ingredients: string
  report: IngredientReport | null
  notes: string
  url: string | null
  inUse: boolean
  createdAt: string
}

export interface LooksDashboard {
  profile: LooksProfile
  routines: Routine[]
  dueToday: Routine[]
  briefing: string[]
  recentImages: LooksImage[]
  analyses: Analysis[]
  hairstyles: SavedHairstyle[]
  wardrobeCount: number
  outfitCount: number
  products: ProductView[]
  consents: Consent[]
  insights: string[]
  ai: { vision: boolean; imageEdit: boolean; why: string | null }
}
