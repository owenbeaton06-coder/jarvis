// Registered Owen Corp applications. A new product adds its manifest here (see docs/OWEN_CORP.md).
import { jarvisManifest } from './jarvis'
import type { AppManifest } from '../registry'

export const MANIFESTS: AppManifest[] = [jarvisManifest]

/** Requests from clients that predate app identification are JARVIS's. */
export const DEFAULT_APP = 'jarvis'
