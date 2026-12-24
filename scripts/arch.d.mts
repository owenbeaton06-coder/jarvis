import type { Plugin } from 'vite'
import type { ArchMap } from '../src/shared/ops/arch'
export function architecture(root: string): ArchMap
export function moduleOf(rel: string): string | null
export function archPlugin(root: string): Plugin
