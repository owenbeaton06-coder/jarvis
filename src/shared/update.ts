// The app's update status (see src/main/update.ts).
export interface UpdateState {
  current: string
  latest: string | null
  available: boolean
  checkedAt: string | null
  /** Absolute download link on the website (when an update is available). */
  url: string | null
  notes: string[]
  error: string | null
}
