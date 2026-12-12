import type { Migration } from './types'

export const m0031: Migration = {
  id: 31,
  name: 'video_library',
  // Video Library: a subject for filtering, a thumbnail, and the personal "apply this" items. Additive.
  sql: `
ALTER TABLE videos ADD COLUMN subject TEXT;
ALTER TABLE videos ADD COLUMN thumb TEXT;
ALTER TABLE videos ADD COLUMN applications TEXT;
`
}
