import { useEffect } from 'react'
import { App } from '@renderer/App'
import { startWebVoice } from '@renderer/webapp/webVoice'

/** The Mac app's screen in the browser, with the browser's microphone and speech for voice. */
export function DesktopApp() {
  useEffect(() => startWebVoice(), [])
  return <App />
}
