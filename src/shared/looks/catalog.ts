// Personal-care knowledge used without AI: hairstyles (with what to tell a barber), eyewear guidance,
// haircut terminology, and routine templates. Recommendations are about style and care, never about
// changing someone's natural features.
import type { FaceShape } from './faceShape'

export type HairLength = 'short' | 'medium' | 'long'
export type HairTexture = 'straight' | 'wavy' | 'curly' | 'coily'

export interface Hairstyle {
  key: string
  name: string
  length: HairLength
  textures: HairTexture[]
  maintenance: 'low' | 'medium' | 'high'
  /** Face shapes this style commonly balances well (a styling convention, not a rule). */
  suits: FaceShape[]
  description: string
  barber: string
  styling: string
}

export const HAIRSTYLES: Hairstyle[] = [
  { key: 'crew-cut', name: 'Crew cut', length: 'short', textures: ['straight', 'wavy', 'curly'], maintenance: 'low', suits: ['oval', 'square', 'oblong', 'diamond'], description: 'Short, tapered sides with slightly longer hair on top.', barber: 'Ask for a crew cut: number 2–3 on the sides tapering into the neckline, about 2–3 cm on top cut with scissors, natural neckline.', styling: 'Little product needed; a small amount of matte paste for texture.' },
  { key: 'textured-crop', name: 'Textured crop', length: 'short', textures: ['straight', 'wavy'], maintenance: 'low', suits: ['oval', 'round', 'oblong', 'heart'], description: 'Short choppy top pushed forward with a blunt or textured fringe and faded sides.', barber: 'Ask for a textured crop: mid or high skin/number-1 fade on the sides, 3–5 cm point-cut on top with a short fringe, textured with thinning or point cutting.', styling: 'Matte clay worked through damp hair, pushed forward.' },
  { key: 'buzz', name: 'Buzz cut', length: 'short', textures: ['straight', 'wavy', 'curly', 'coily'], maintenance: 'low', suits: ['oval', 'square', 'diamond'], description: 'Uniform very short length all over.', barber: 'Ask for a buzz cut with a number 2–4 all over (or one grade shorter on the sides), square or rounded neckline.', styling: 'No product; protect the scalp from sun.' },
  { key: 'side-part', name: 'Classic side part', length: 'short', textures: ['straight', 'wavy'], maintenance: 'medium', suits: ['oval', 'round', 'square', 'oblong', 'heart', 'diamond'], description: 'Tidy short sides with a defined part and longer top combed to one side.', barber: 'Ask for a classic side part: scissor or number 3 taper on the sides, 5–7 cm on top, part on your natural crown side (a hard part line is optional).', styling: 'Light pomade or cream; blow-dry the top in the direction of the part.' },
  { key: 'quiff', name: 'Quiff', length: 'medium', textures: ['straight', 'wavy'], maintenance: 'high', suits: ['round', 'square', 'oval', 'heart'], description: 'Short sides with longer front hair styled up and back, adding height.', barber: 'Ask for a quiff: taper or low fade on the sides, longest at the front (7–10 cm) graduating shorter towards the crown.', styling: 'Blow-dry upward with a round brush, then a medium-hold product.' },
  { key: 'pompadour', name: 'Pompadour', length: 'medium', textures: ['straight', 'wavy'], maintenance: 'high', suits: ['round', 'oval', 'square'], description: 'Volume swept up and back from the forehead.', barber: 'Ask for a pompadour: short tapered sides, 8–12 cm on top kept long at the front, no thinning at the front.', styling: 'Blow-dry back; pomade for shine or clay for a matte finish.' },
  { key: 'slick-back', name: 'Slicked back', length: 'medium', textures: ['straight', 'wavy'], maintenance: 'medium', suits: ['oval', 'square', 'diamond', 'heart'], description: 'Top combed straight back with neat sides.', barber: 'Ask for a slick back: 7–10 cm on top all one length, scissor-cut or tapered sides, keep weight at the crown.', styling: 'Water-based pomade combed back on damp hair.' },
  { key: 'french-crop', name: 'French crop', length: 'short', textures: ['straight', 'wavy', 'curly'], maintenance: 'low', suits: ['oval', 'oblong', 'heart', 'diamond'], description: 'Short top with a straight fringe across the forehead.', barber: 'Ask for a French crop: fade or taper on the sides, short textured top with a blunt fringe sitting above the brows.', styling: 'Small amount of matte product; fringe pushed forward.' },
  { key: 'curly-top-fade', name: 'Curly top with fade', length: 'short', textures: ['curly', 'coily'], maintenance: 'medium', suits: ['oval', 'round', 'oblong', 'heart', 'square'], description: 'Defined curls on top with faded sides.', barber: 'Ask for a curly top: low or mid fade on the sides, keep 4–6 cm of curl on top, shape with scissors on dry hair so curls are cut where they sit.', styling: 'Leave-in conditioner and curl cream on damp hair; scrunch, avoid brushing dry.' },
  { key: 'high-top', name: 'High top / sculpted afro', length: 'medium', textures: ['coily'], maintenance: 'medium', suits: ['round', 'oval', 'square'], description: 'Height on top with shorter sides, shaped to a clean outline.', barber: 'Ask for a high top: skin or low fade on the sides, top shaped to the height you want with a flat or rounded top, sharp line-up.', styling: 'Moisturising leave-in; pick gently to shape.' },
  { key: 'twists', name: 'Twists', length: 'medium', textures: ['coily', 'curly'], maintenance: 'medium', suits: ['oval', 'round', 'square', 'oblong', 'heart', 'diamond'], description: 'Two-strand or comb twists across the top.', barber: 'Ask for twists with tapered sides; agree the twist size and length you want first.', styling: 'Light oil or twisting butter; sleep with a durag or satin cap.' },
  { key: 'mid-length-layers', name: 'Mid-length layers', length: 'medium', textures: ['straight', 'wavy', 'curly'], maintenance: 'medium', suits: ['round', 'square', 'oval', 'heart', 'diamond'], description: 'Chin-to-collar length with layers for movement.', barber: 'Ask for collar-length layers: keep length around the ears and nape, long layers through the top for movement, texture the ends.', styling: 'Sea-salt spray or light cream; air-dry or rough-dry.' },
  { key: 'curtains', name: 'Curtains / middle part', length: 'medium', textures: ['straight', 'wavy'], maintenance: 'medium', suits: ['oval', 'oblong', 'heart', 'square'], description: 'Centre-parted front falling to both sides.', barber: 'Ask for curtains: 10–12 cm at the front parted in the middle, layered so it falls away from the face, scissor-cut sides over the ears.', styling: 'Blow-dry each side away from the part; light cream.' },
  { key: 'shoulder-length', name: 'Shoulder length', length: 'long', textures: ['straight', 'wavy', 'curly'], maintenance: 'medium', suits: ['oval', 'square', 'diamond', 'heart'], description: 'Hair grown to the shoulders, layered or one length.', barber: 'Ask to keep the length at the shoulders, remove split ends, add long face-framing layers if you want movement.', styling: 'Conditioner every wash; heat protectant before tools.' },
  { key: 'long-layers', name: 'Long layers', length: 'long', textures: ['straight', 'wavy', 'curly'], maintenance: 'medium', suits: ['round', 'square', 'oval', 'heart', 'diamond', 'oblong'], description: 'Long hair with layers starting below the chin.', barber: 'Ask for long layers starting at the chin or below, a light trim to the ends, face-framing pieces if you like.', styling: 'Wide-tooth comb on wet hair; light oil on the ends.' },
  { key: 'bob', name: 'Bob', length: 'medium', textures: ['straight', 'wavy'], maintenance: 'medium', suits: ['oval', 'oblong', 'heart', 'square'], description: 'Jaw-to-chin length cut, straight or angled.', barber: 'Ask for a bob at chin length (or just below the jaw), blunt or softly layered ends, decide fringe or no fringe.', styling: 'Smoothing cream; flat iron or round brush for a sleek finish.' },
  { key: 'pixie', name: 'Pixie cut', length: 'short', textures: ['straight', 'wavy', 'curly'], maintenance: 'medium', suits: ['oval', 'heart', 'diamond'], description: 'Short, cropped cut with longer pieces on top and at the fringe.', barber: 'Ask for a pixie: short at the back and sides, 5–8 cm on top, a soft side-swept fringe.', styling: 'Texture paste; regular trims every 4–6 weeks.' },
  { key: 'man-bun', name: 'Long hair tied up', length: 'long', textures: ['straight', 'wavy', 'curly'], maintenance: 'medium', suits: ['oval', 'oblong', 'square', 'diamond'], description: 'Long top hair tied at the crown or nape.', barber: 'Ask to keep the length on top and trim the ends; optional undercut on the sides if you prefer.', styling: 'Soft, snag-free ties; avoid pulling tightly every day.' }
]

export const EYEWEAR: Record<FaceShape, { frames: string[]; why: string }> = {
  oval: { frames: ['Most frame shapes', 'Wayfarer', 'Square', 'Aviator'], why: 'Balanced proportions suit most frames; choose frames about as wide as the widest part of the face.' },
  round: { frames: ['Rectangular', 'Square', 'Wayfarer', 'Browline'], why: 'Angular frames add definition alongside softer curves.' },
  square: { frames: ['Round', 'Oval', 'Aviator', 'Rimless'], why: 'Curved frames soften a strong, angular jawline.' },
  oblong: { frames: ['Oversized', 'Deep square', 'Round with a strong top line', 'Decorative temples'], why: 'Frames with more height and width help balance length.' },
  heart: { frames: ['Bottom-heavy frames', 'Round', 'Aviator', 'Light rimless'], why: 'Frames wider at the bottom balance a wider brow line.' },
  diamond: { frames: ['Oval', 'Cat-eye', 'Browline', 'Rimless'], why: 'Frames with a strong brow line or curves complement wide cheekbones.' }
}

export const HAIR_TERMS: { term: string; meaning: string }[] = [
  { term: 'Fade', meaning: 'Hair on the sides and back blends gradually from very short (or skin) to longer. Low, mid and high describe where the shortest part ends.' },
  { term: 'Taper', meaning: 'A gentler, more conservative fade that mainly shortens the hairline at the sideburns and nape.' },
  { term: 'Clipper guard (number)', meaning: 'Guard sizes: #1 ≈ 3 mm, #2 ≈ 6 mm, #3 ≈ 10 mm, #4 ≈ 13 mm. Lower numbers are shorter.' },
  { term: 'Undercut', meaning: 'Sides cut short with a sharp disconnection from the longer top (no blending).' },
  { term: 'Texturising / point cutting', meaning: 'Cutting into the ends to remove bulk and add movement instead of a blunt line.' },
  { term: 'Neckline (block / tapered / rounded)', meaning: 'How the hair finishes at the back of the neck. Tapered grows out most naturally.' },
  { term: 'Line-up / edge-up', meaning: 'Crisp outline around the forehead, temples and neck made with trimmers or a razor.' },
  { term: 'Layers', meaning: 'Different lengths cut through the hair to create shape and movement.' },
  { term: 'Fringe (bangs)', meaning: 'Hair cut to fall over the forehead.' },
  { term: 'Crown', meaning: 'The top-back of the head where hair often grows in a swirl; it affects how a cut sits.' }
]

export type RoutineArea = 'skin' | 'hair' | 'grooming' | 'oral' | 'nails' | 'fragrance' | 'wellness'

export interface RoutineTemplate {
  key: string
  area: RoutineArea
  name: string
  frequency: 'daily' | 'weekly' | 'weekdays'
  target: number
  days?: number[]
  reminder?: string
  minutes: number
  steps: string[]
  note?: string
}

export const ROUTINE_TEMPLATES: RoutineTemplate[] = [
  { key: 'skin-am', area: 'skin', name: 'Morning skincare', frequency: 'daily', target: 1, reminder: '07:30', minutes: 5, steps: ['Rinse or gentle cleanser', 'Moisturiser', 'Broad-spectrum sunscreen (SPF 30+)'] },
  { key: 'skin-pm', area: 'skin', name: 'Evening skincare', frequency: 'daily', target: 1, reminder: '21:30', minutes: 5, steps: ['Gentle cleanser', 'Treatment product if you use one (introduce new actives slowly)', 'Moisturiser'] },
  { key: 'hair-wash', area: 'hair', name: 'Hair wash and condition', frequency: 'weekly', target: 3, minutes: 10, steps: ['Shampoo the scalp', 'Condition lengths and ends', 'Towel-dry gently; heat protectant before heat tools'], note: 'Curly and coily hair often needs fewer washes per week.' },
  { key: 'oral', area: 'oral', name: 'Oral care', frequency: 'daily', target: 1, reminder: '22:00', minutes: 4, steps: ['Brush for two minutes with fluoride toothpaste', 'Floss or interdental brushes', 'Tongue clean (optional)'] },
  { key: 'nails', area: 'nails', name: 'Nail care', frequency: 'weekly', target: 1, minutes: 10, steps: ['Trim nails straight across', 'File edges smooth', 'Push back cuticles gently after a shower (do not cut them)', 'Hand cream'] },
  { key: 'beard', area: 'grooming', name: 'Facial hair maintenance', frequency: 'weekly', target: 2, minutes: 10, steps: ['Trim to your chosen length', 'Tidy the neckline (about two fingers above the Adam’s apple) and cheek line', 'Beard oil or balm'] },
  { key: 'brows', area: 'grooming', name: 'Eyebrow tidy', frequency: 'weekly', target: 1, minutes: 5, steps: ['Brush brows upward', 'Trim only hairs that extend well past the brow line', 'Remove obvious stray hairs between the brows — keep the natural shape'] },
  { key: 'shower', area: 'grooming', name: 'Shower and body care', frequency: 'daily', target: 1, minutes: 10, steps: ['Shower', 'Deodorant or antiperspirant', 'Body moisturiser on dry areas'] },
  { key: 'fragrance', area: 'fragrance', name: 'Fragrance (light application)', frequency: 'weekdays', target: 1, days: [1, 2, 3, 4, 5], minutes: 1, steps: ['One or two sprays on pulse points (neck, wrists) after showering', 'Avoid rubbing wrists together'] },
  { key: 'sleep', area: 'wellness', name: 'Wind-down and consistent bedtime', frequency: 'daily', target: 1, reminder: '22:30', minutes: 20, steps: ['Screens away 30 minutes before bed', 'Same bedtime and wake time most days', 'Cool, dark room'] },
  { key: 'hydration', area: 'wellness', name: 'Hydration', frequency: 'daily', target: 1, reminder: '12:00', minutes: 1, steps: ['Keep water nearby and drink regularly through the day, more when active or in heat'] },
  { key: 'movement', area: 'wellness', name: 'Movement and mobility', frequency: 'weekly', target: 4, minutes: 30, steps: ['A walk, sport or workout you enjoy', '5–10 minutes of mobility (hips, shoulders, upper back)', 'Rest days count as part of the plan'], note: 'Aim for a sustainable amount that feels good; increase gradually.' },
  { key: 'posture', area: 'wellness', name: 'Posture breaks', frequency: 'weekdays', target: 1, days: [1, 2, 3, 4, 5], reminder: '15:00', minutes: 3, steps: ['Stand up and move every hour when sitting', 'Chin tucks and shoulder-blade squeezes', 'Screen at eye level'] }
]

export const WELLNESS_GUIDE: { topic: string; points: string[] }[] = [
  { topic: 'Activity', points: ['Health guidelines for adults suggest about 150 minutes of moderate activity a week plus muscle-strengthening on two days; teenagers about 60 minutes a day.', 'Choose activities you enjoy so they last; build up gradually and rest when sore or unwell.'] },
  { topic: 'Sleep', points: ['Most adults need 7–9 hours; teenagers 8–10.', 'A regular schedule matters as much as the total.'] },
  { topic: 'Nutrition', points: ['Regular meals with vegetables, fruit, whole grains and protein support energy, skin and hair.', 'JARVIS does not set diets or calorie targets; for personal nutrition advice speak to a doctor or registered dietitian.'] },
  { topic: 'Posture and mobility', points: ['Frequent position changes help more than a single “perfect” posture.', 'Gentle daily mobility for hips, shoulders and upper back reduces stiffness.'] },
  { topic: 'Recovery', points: ['Sleep, hydration and rest days are part of training.', 'Persistent pain, dizziness or unusual fatigue deserve a check with a healthcare professional.'] }
]

/** Hairstyle suggestions: stated preferences first, then (optionally) the face-shape estimate. */
export function recommendHairstyles(o: { shape?: FaceShape | null; length?: HairLength | null; texture?: HairTexture | null; maintenance?: 'low' | 'medium' | 'high' | null }, max = 6): (Hairstyle & { reasons: string[] })[] {
  const order = { low: 0, medium: 1, high: 2 }
  return HAIRSTYLES.map((h) => {
    const reasons: string[] = []
    let score = 0
    if (o.texture) {
      if (h.textures.includes(o.texture)) {
        score += 3
        reasons.push(`works with ${o.texture} hair`)
      } else score -= 4
    }
    if (o.length) {
      if (h.length === o.length) {
        score += 2
        reasons.push(`${o.length} length, as you prefer`)
      } else score -= 1
    }
    if (o.maintenance) {
      if (order[h.maintenance] <= order[o.maintenance]) {
        score += 1
        reasons.push(`${h.maintenance} maintenance`)
      } else score -= 2
    }
    if (o.shape && h.suits.includes(o.shape)) {
      score += 2
      reasons.push(`commonly suggested for an estimated ${o.shape} face shape`)
    }
    return { ...h, reasons, score }
  })
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map(({ score: _s, ...h }) => h)
}
