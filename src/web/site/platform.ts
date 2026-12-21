// Which device is visiting the download centre (pure, so it can be tested).
export type Platform = 'mac' | 'windows' | 'ios' | 'android' | 'web'
export interface Detected {
  platform: Platform
  label: string
  /** Only when the browser says so (Chromium's client hints); null = unknown. */
  intelMac: boolean | null
}

/** Work out the visitor's device from the browser (iPadOS reports itself as a Mac with touch). */
export function detectPlatform(ua: string, platform: string, touchPoints: number): Detected {
  if (/iPhone|iPod/.test(ua)) return { platform: 'ios', label: 'iPhone', intelMac: null }
  if (/iPad/.test(ua) || (platform === 'MacIntel' && touchPoints > 1)) return { platform: 'ios', label: 'iPad', intelMac: null }
  if (/Android/.test(ua)) return { platform: 'android', label: 'Android', intelMac: null }
  if (/Macintosh|Mac OS X/.test(ua)) return { platform: 'mac', label: 'Mac', intelMac: null }
  if (/Windows/.test(ua)) return { platform: 'windows', label: 'Windows PC', intelMac: null }
  if (/CrOS/.test(ua)) return { platform: 'web', label: 'Chromebook', intelMac: null }
  if (/Linux/.test(ua)) return { platform: 'web', label: 'Linux computer', intelMac: null }
  return { platform: 'web', label: 'this device', intelMac: null }
}
