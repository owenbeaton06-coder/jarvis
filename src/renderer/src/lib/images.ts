// Scale images client-side before sending: max 1568 px on the long edge (Claude's sweet spot),
// JPEG 0.85, plus a 96 px thumbnail for the chat bubble.
export async function prepareImage(file: File): Promise<{ data: string; mediaType: 'image/jpeg' | 'image/png'; thumb: string }> {
  const bmp = await createImageBitmap(file)
  const scale = (max: number) => Math.min(1, max / Math.max(bmp.width, bmp.height))
  const draw = (max: number, type: string, q: number) => {
    const s = scale(max)
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * s)
    c.height = Math.round(bmp.height * s)
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
    return c.toDataURL(type, q)
  }
  const keepPng = file.type === 'image/png' && file.size < 1_500_000
  const full = draw(1568, keepPng ? 'image/png' : 'image/jpeg', 0.85)
  const thumb = draw(96, 'image/jpeg', 0.7)
  bmp.close()
  return { data: full.split(',')[1], mediaType: keepPng ? 'image/png' : 'image/jpeg', thumb }
}

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic']
