// Lighter animations (top-bar toggle): animation loops read this flag every frame, so switching is
// instant and needs no re-render. Set on <html data-perf> by applyAppearance.
export const isLite = (): boolean => document.documentElement.dataset.perf === 'lite'
/** Frame interval in lighter mode (~24 fps). */
export const LITE_FRAME_MS = 41
