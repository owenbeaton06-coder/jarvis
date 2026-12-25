// Looks: photos, routines and wardrobe. What the screens can ask for; the work happens in the services on `jarvis`.
import { z } from 'zod'
import { ConsentRequired, LooksService } from '../looks/service'
import type { JarvisApp } from '../app'

export function looksHandlers(jarvis: JarvisApp) {
  const L = jarvis.looks
  const id = (v: unknown) => z.number().int().positive().parse(v)
  const b64 = (v: unknown, maxMb = 25) => {
    const s = z.string().max(Math.ceil(maxMb * 1.4 * 1024 * 1024)).parse(v)
    return Buffer.from(s, 'base64')
  }
  const kinds = z.enum(['front', 'left', 'right', 'reference', 'hairstyle', 'wardrobe', 'label', 'preview'])
  const purpose = z.enum(['hair-analysis', 'skin-observation', 'hairstyle-preview', 'wardrobe-tagging', 'hairstyle-reference'])
  // Consent: a structured answer the UI turns into a clear question, not an error.
  const consentAware = async <T>(f: () => Promise<T>): Promise<T | { needsConsent: { purpose: string; provider: string; text: string } }> => {
    try {
      return await f()
    } catch (e) {
      if (e instanceof ConsentRequired) return { needsConsent: { purpose: e.purpose, provider: e.provider, text: e.message } }
      throw e
    }
  }
  return {
    'looks.dashboard': () => L.dashboard(),
    'looks.setProfile': (patch: Partial<import('@shared/looks/types').LooksProfile>) => L.setProfile(patch ?? {}),
    'looks.addImage': (data: string, kind: string, o?: { note?: string; keep?: boolean }) => L.addImage(b64(data), kinds.parse(kind), { note: o?.note, keep: !!o?.keep }),
    'looks.images': (kind?: string) => L.images(kind ? kinds.parse(kind) : undefined),
    'looks.imageData': (iid: number) => L.imageData(id(iid)),
    'looks.keepImage': (iid: number, confirmed: boolean) => L.keepImage(id(iid), confirmed === true),
    'looks.deleteImage': (iid: number) => L.deleteImage(id(iid)),
    'looks.deleteAllPhotos': () => L.deleteAllPhotos(),
    'looks.liveCheck': (frame: string) => L.liveCheck(z.string().max(3_000_000).parse(frame)),
    'looks.faceShape': (iid: number) => L.faceShape(id(iid)),
    'looks.keepFaceShape': (shape: string | null) => L.keepFaceShape(shape ? z.enum(['oval', 'round', 'square', 'oblong', 'heart', 'diamond']).parse(shape) : null),
    'looks.cloudAnalysis': (p: string, iid: number, consentOnce?: boolean) => consentAware(() => L.cloudAnalysis(purpose.exclude(['hairstyle-preview']).parse(p), id(iid), { consentOnce: consentOnce === true })),
    'looks.preview': (iid: number, style: string, mask?: string | null, consentOnce?: boolean) => consentAware(() => L.hairstylePreview(id(iid), z.string().min(2).max(300).parse(style), { mask: mask ? b64(mask, 10) : null, consentOnce: consentOnce === true })),
    'looks.consents': () => L.consents(),
    'looks.grantConsent': (p: string, scope: 'once' | 'always', provider: string) => L.grantConsent(purpose.parse(p), z.enum(['once', 'always']).parse(scope), z.string().max(120).parse(provider)),
    'looks.revokeConsent': (cid: number) => L.revokeConsent(id(cid)),
    'looks.analyses': () => L.analyses(50),
    'looks.deleteAnalysis': (aid: number) => L.deleteAnalysis(id(aid)),
    'looks.recommendations': () => L.recommendations(),
    'looks.saveHairstyle': (h: { name?: string; catalogKey?: string | null; imageId?: number | null; url?: string | null; notes?: string }) => L.saveHairstyle(h ?? {}),
    'looks.deleteHairstyle': (hid: number) => L.deleteHairstyle(id(hid)),
    'looks.routines': (all?: boolean) => L.routines(!!all),
    'looks.createRoutine': (o: Parameters<LooksService['createRoutine']>[0]) => L.createRoutine(o ?? {}),
    'looks.completeRoutine': (rid: number, done: boolean) => L.completeRoutine(id(rid), done !== false),
    'looks.archiveRoutine': (rid: number) => L.archiveRoutine(id(rid)),
    'looks.wardrobe': () => L.wardrobe(),
    'looks.addWardrobeItem': (i: Parameters<LooksService['addWardrobeItem']>[0]) => L.addWardrobeItem(i),
    'looks.updateWardrobeItem': (wid: number, patch: Parameters<LooksService['updateWardrobeItem']>[1]) => L.updateWardrobeItem(id(wid), patch ?? {}),
    'looks.deleteWardrobeItem': (wid: number) => L.deleteWardrobeItem(id(wid)),
    'looks.checkCombination': (ids: number[]) => L.checkCombination((ids ?? []).map((x) => id(x))),
    'looks.outfitIdeas': (occasion: string, season?: string) => L.outfitIdeas(z.enum(['everyday', 'work', 'interview', 'date', 'party', 'formal-event', 'gym', 'outdoors']).parse(occasion), season ? z.enum(['warm', 'cold', 'any']).parse(season) : 'any'),
    'looks.outfits': () => L.outfits(),
    'looks.saveOutfit': (o: { name: string; itemIds: number[]; occasion?: string; notes?: string }) => L.saveOutfit(o),
    'looks.deleteOutfit': (oid: number) => L.deleteOutfit(id(oid)),
    'looks.products': () => L.products(),
    'looks.saveProduct': (p: Parameters<LooksService['saveProduct']>[0]) => L.saveProduct(p),
    'looks.deleteProduct': (pid: number) => L.deleteProduct(id(pid)),
    'looks.analyzeText': (text: string) => L.analyzeText(z.string().max(20000).parse(text)),
    'looks.readLabel': (iid: number) => L.readLabel(id(iid)),
    'looks.researchProduct': (q: string) => L.researchProduct(z.string().max(300).parse(q)),
    'looks.preferences': () => L.preferences(),
    'looks.rememberPreference': (text: string) => L.rememberPreference(z.string().max(600).parse(text)),
    'looks.forgetPreference': (mid: number) => L.forgetPreference(id(mid)),
    'looks.report': (period: 'week' | 'month') => L.report(period === 'month' ? 'month' : 'week')
  }
}
