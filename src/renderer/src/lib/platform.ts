/** True on the website and phone, false inside the Mac app. */
export const isWeb = (): boolean => window.jarvis.platform === 'web'
