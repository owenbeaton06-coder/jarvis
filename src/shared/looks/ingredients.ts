// Ingredient lists (typed, pasted or read from a label photo on this Mac): split into ingredients,
// matched against a reference of common cosmetic ingredients, with what each generally does, why it
// is used, irritation considerations and where the product fits in a routine. Educational only —
// not a diagnosis, and not a promise of results.

export type IngredientRole = 'humectant' | 'emollient' | 'occlusive' | 'exfoliant' | 'retinoid' | 'antioxidant' | 'soothing' | 'barrier' | 'surfactant' | 'preservative' | 'fragrance' | 'sunscreen' | 'brightening' | 'solvent' | 'texture' | 'conditioning' | 'acne'

export interface IngredientInfo {
  key: string
  names: string[]
  roles: IngredientRole[]
  does: string
  irritation: 'low' | 'moderate' | 'higher'
  note?: string
}

export const INGREDIENTS: IngredientInfo[] = [
  { key: 'water', names: ['aqua', 'water', 'eau'], roles: ['solvent'], does: 'Base that dissolves other ingredients.', irritation: 'low' },
  { key: 'glycerin', names: ['glycerin', 'glycerine', 'glycerol'], roles: ['humectant'], does: 'Draws water into the skin’s outer layer to keep it hydrated.', irritation: 'low' },
  { key: 'hyaluronic', names: ['sodium hyaluronate', 'hyaluronic acid', 'hydrolyzed hyaluronic acid'], roles: ['humectant'], does: 'Holds water to hydrate and plump the surface of the skin.', irritation: 'low' },
  { key: 'niacinamide', names: ['niacinamide', 'nicotinamide'], roles: ['barrier', 'brightening'], does: 'Vitamin B3; supports the skin barrier and can help with uneven tone and oiliness.', irritation: 'low', note: 'High concentrations can cause flushing in some people.' },
  { key: 'ceramides', names: ['ceramide np', 'ceramide ap', 'ceramide eop', 'ceramide ns', 'ceramide eos', 'ceramide 3', 'ceramide 6 ii', 'ceramide 1'], roles: ['barrier'], does: 'Lipids naturally found in skin that help keep the barrier intact.', irritation: 'low' },
  { key: 'cholesterol', names: ['cholesterol'], roles: ['barrier', 'emollient'], does: 'Barrier lipid that works with ceramides and fatty acids.', irritation: 'low' },
  { key: 'squalane', names: ['squalane'], roles: ['emollient'], does: 'Lightweight oil that softens skin and reduces water loss.', irritation: 'low' },
  { key: 'shea', names: ['butyrospermum parkii butter', 'shea butter', 'butyrospermum parkii (shea) butter'], roles: ['emollient', 'occlusive'], does: 'Rich butter that softens and seals in moisture.', irritation: 'low' },
  { key: 'petrolatum', names: ['petrolatum', 'petroleum jelly'], roles: ['occlusive'], does: 'Forms a film that strongly reduces water loss.', irritation: 'low' },
  { key: 'dimethicone', names: ['dimethicone', 'cyclopentasiloxane', 'dimethiconol', 'amodimethicone'], roles: ['occlusive', 'texture', 'conditioning'], does: 'Silicones give slip, smoothness and a light protective layer (in hair care: shine and detangling).', irritation: 'low' },
  { key: 'mineral-oil', names: ['mineral oil', 'paraffinum liquidum'], roles: ['occlusive', 'emollient'], does: 'Occlusive oil that reduces water loss.', irritation: 'low' },
  { key: 'urea', names: ['urea'], roles: ['humectant', 'exfoliant'], does: 'Hydrates and, at higher strengths, softens rough skin.', irritation: 'low' },
  { key: 'panthenol', names: ['panthenol', 'd-panthenol', 'dexpanthenol'], roles: ['humectant', 'soothing', 'conditioning'], does: 'Pro-vitamin B5; hydrates and soothes skin, adds softness to hair.', irritation: 'low' },
  { key: 'allantoin', names: ['allantoin'], roles: ['soothing'], does: 'Soothing and softening.', irritation: 'low' },
  { key: 'centella', names: ['centella asiatica extract', 'madecassoside', 'asiaticoside', 'centella asiatica leaf extract'], roles: ['soothing'], does: 'Plant extract used to calm skin.', irritation: 'low' },
  { key: 'aloe', names: ['aloe barbadensis leaf juice', 'aloe barbadensis leaf extract', 'aloe vera'], roles: ['soothing', 'humectant'], does: 'Soothing, lightly hydrating.', irritation: 'low' },
  { key: 'glycolic', names: ['glycolic acid'], roles: ['exfoliant'], does: 'Alpha-hydroxy acid (AHA) that loosens dead surface cells for smoother texture.', irritation: 'higher', note: 'Can sting and increases sun sensitivity — use sunscreen; start a few times a week.' },
  { key: 'lactic', names: ['lactic acid'], roles: ['exfoliant', 'humectant'], does: 'Gentler AHA that exfoliates and hydrates.', irritation: 'moderate', note: 'Increases sun sensitivity; introduce gradually.' },
  { key: 'mandelic', names: ['mandelic acid'], roles: ['exfoliant'], does: 'Large-molecule AHA, usually gentler.', irritation: 'moderate' },
  { key: 'salicylic', names: ['salicylic acid', 'beta hydroxy acid', 'bha'], roles: ['exfoliant', 'acne'], does: 'Oil-soluble beta-hydroxy acid that exfoliates inside pores; common in products for oily and blemish-prone skin.', irritation: 'moderate', note: 'Can be drying; people with aspirin sensitivity may prefer to avoid it.' },
  { key: 'pha', names: ['gluconolactone', 'lactobionic acid'], roles: ['exfoliant', 'humectant'], does: 'Poly-hydroxy acids: very gentle exfoliation.', irritation: 'low' },
  { key: 'retinol', names: ['retinol', 'retinal', 'retinaldehyde', 'retinyl palmitate', 'hydroxypinacolone retinoate', 'retinyl retinoate'], roles: ['retinoid'], does: 'Vitamin A derivatives that speed cell turnover and are used for texture and signs of ageing.', irritation: 'higher', note: 'Start slowly (a few nights a week), use at night, wear sunscreen; avoid during pregnancy unless a clinician advises otherwise.' },
  { key: 'bakuchiol', names: ['bakuchiol'], roles: ['antioxidant'], does: 'Plant compound often used as a gentler retinol alternative.', irritation: 'low' },
  { key: 'vitamin-c', names: ['ascorbic acid', 'l-ascorbic acid', 'sodium ascorbyl phosphate', 'magnesium ascorbyl phosphate', 'ascorbyl glucoside', '3-o-ethyl ascorbic acid', 'tetrahexyldecyl ascorbate'], roles: ['antioxidant', 'brightening'], does: 'Vitamin C: antioxidant that can help with uneven tone; usually used in the morning under sunscreen.', irritation: 'moderate', note: 'Pure ascorbic acid at high strength can sting.' },
  { key: 'vitamin-e', names: ['tocopherol', 'tocopheryl acetate'], roles: ['antioxidant'], does: 'Antioxidant that also protects the product’s oils.', irritation: 'low' },
  { key: 'azelaic', names: ['azelaic acid'], roles: ['brightening', 'acne', 'soothing'], does: 'Used for uneven tone and redness-prone or blemish-prone skin.', irritation: 'moderate', note: 'Mild tingling is common at first.' },
  { key: 'benzoyl', names: ['benzoyl peroxide'], roles: ['acne'], does: 'Antibacterial ingredient used in blemish treatments.', irritation: 'higher', note: 'Drying; bleaches fabric. For persistent acne, a pharmacist or doctor can advise.' },
  { key: 'zinc-oxide', names: ['zinc oxide'], roles: ['sunscreen', 'soothing'], does: 'Mineral UV filter (broad spectrum).', irritation: 'low', note: 'Can leave a white cast.' },
  { key: 'titanium-dioxide', names: ['titanium dioxide'], roles: ['sunscreen'], does: 'Mineral UV filter.', irritation: 'low' },
  { key: 'chemical-filters', names: ['avobenzone', 'butyl methoxydibenzoylmethane', 'octocrylene', 'homosalate', 'octisalate', 'ethylhexyl salicylate', 'ethylhexyl methoxycinnamate', 'octinoxate', 'bis-ethylhexyloxyphenol methoxyphenyl triazine', 'diethylamino hydroxybenzoyl hexyl benzoate', 'ethylhexyl triazone', 'drometrizole trisiloxane', 'methylene bis-benzotriazolyl tetramethylbutylphenol'], roles: ['sunscreen'], does: 'Organic UV filters that absorb UV light.', irritation: 'moderate', note: 'Some people find certain filters sting around the eyes.' },
  { key: 'sls', names: ['sodium lauryl sulfate', 'sodium laureth sulfate', 'ammonium lauryl sulfate', 'ammonium laureth sulfate'], roles: ['surfactant'], does: 'Strong cleansing agents that create lather.', irritation: 'moderate', note: 'Can feel stripping for dry or sensitive skin and curly hair.' },
  { key: 'mild-surfactants', names: ['cocamidopropyl betaine', 'sodium cocoyl isethionate', 'decyl glucoside', 'coco-glucoside', 'lauryl glucoside', 'sodium lauroyl sarcosinate', 'disodium cocoamphodiacetate', 'sodium methyl cocoyl taurate'], roles: ['surfactant'], does: 'Gentler cleansing agents.', irritation: 'low' },
  { key: 'fatty-alcohols', names: ['cetyl alcohol', 'cetearyl alcohol', 'stearyl alcohol', 'behenyl alcohol'], roles: ['emollient', 'texture'], does: 'Fatty alcohols that thicken and soften — not drying like denatured alcohol.', irritation: 'low' },
  { key: 'alcohol-denat', names: ['alcohol denat', 'alcohol denat.', 'sd alcohol', 'ethanol', 'alcohol'], roles: ['solvent'], does: 'Denatured alcohol: helps products feel light and dry quickly.', irritation: 'moderate', note: 'High on the list it can feel drying for dry or sensitive skin.' },
  { key: 'fragrance', names: ['parfum', 'fragrance', 'aroma'], roles: ['fragrance'], does: 'Scent.', irritation: 'moderate', note: 'Fragrance is a common cause of sensitivity; fragrance-free products are an option if you react.' },
  { key: 'fragrance-allergens', names: ['limonene', 'linalool', 'citronellol', 'geraniol', 'citral', 'eugenol', 'coumarin', 'benzyl alcohol', 'benzyl salicylate', 'hexyl cinnamal', 'cinnamal', 'farnesol'], roles: ['fragrance'], does: 'Fragrance components that must be listed because some people are sensitive to them.', irritation: 'moderate' },
  { key: 'essential-oils', names: ['lavandula angustifolia oil', 'lavender oil', 'tea tree oil', 'melaleuca alternifolia leaf oil', 'citrus aurantium dulcis peel oil', 'peppermint oil', 'mentha piperita oil', 'eucalyptus globulus leaf oil', 'rosmarinus officinalis leaf oil', 'citrus limon peel oil', 'bergamot oil'], roles: ['fragrance'], does: 'Plant oils used for scent or feel.', irritation: 'moderate', note: 'Can irritate sensitive skin; citrus oils can increase sun sensitivity.' },
  { key: 'phenoxyethanol', names: ['phenoxyethanol', 'ethylhexylglycerin'], roles: ['preservative'], does: 'Preservative system that keeps the product free of microbes.', irritation: 'low' },
  { key: 'parabens', names: ['methylparaben', 'propylparaben', 'ethylparaben', 'butylparaben'], roles: ['preservative'], does: 'Preservatives used for decades at regulated concentrations.', irritation: 'low' },
  { key: 'other-preservatives', names: ['sodium benzoate', 'potassium sorbate', 'chlorphenesin', 'caprylyl glycol', '1,2-hexanediol'], roles: ['preservative'], does: 'Preservatives or preservative boosters.', irritation: 'low' },
  { key: 'mit', names: ['methylisothiazolinone', 'methylchloroisothiazolinone'], roles: ['preservative'], does: 'Preservatives mostly limited to rinse-off products.', irritation: 'higher', note: 'A known contact allergen for some people.' },
  { key: 'thickeners', names: ['xanthan gum', 'carbomer', 'hydroxyethylcellulose', 'acrylates/c10-30 alkyl acrylate crosspolymer', 'sodium polyacrylate'], roles: ['texture'], does: 'Thickens or stabilises the formula.', irritation: 'low' },
  { key: 'emulsifiers', names: ['polysorbate 20', 'polysorbate 60', 'polysorbate 80', 'glyceryl stearate', 'peg-100 stearate', 'ceteareth-20', 'steareth-21'], roles: ['texture'], does: 'Helps oil and water mix.', irritation: 'low' },
  { key: 'peptides', names: ['palmitoyl tripeptide-1', 'palmitoyl tetrapeptide-7', 'acetyl hexapeptide-8', 'copper tripeptide-1', 'palmitoyl pentapeptide-4'], roles: ['conditioning'], does: 'Peptides used in products aimed at skin firmness and texture.', irritation: 'low' },
  { key: 'plant-oils', names: ['argania spinosa kernel oil', 'argan oil', 'simmondsia chinensis seed oil', 'jojoba oil', 'cocos nucifera oil', 'coconut oil', 'helianthus annuus seed oil', 'sunflower seed oil', 'olea europaea fruit oil', 'rosa canina fruit oil'], roles: ['emollient'], does: 'Plant oils that soften skin or add shine to hair.', irritation: 'low', note: 'Coconut oil can feel heavy on oily skin.' },
  { key: 'conditioning-agents', names: ['behentrimonium chloride', 'cetrimonium chloride', 'behentrimonium methosulfate', 'polyquaternium-10', 'guar hydroxypropyltrimonium chloride', 'hydrolyzed keratin', 'hydrolyzed wheat protein'], roles: ['conditioning'], does: 'Conditioning agents that smooth and detangle hair.', irritation: 'low' },
  { key: 'zinc-pca', names: ['zinc pca', 'zinc gluconate'], roles: ['acne'], does: 'Zinc salts used in products for oily skin.', irritation: 'low' },
  { key: 'ketoconazole', names: ['ketoconazole', 'zinc pyrithione', 'piroctone olamine', 'selenium sulfide'], roles: ['acne'], does: 'Anti-dandruff active ingredients used in scalp shampoos.', irritation: 'moderate', note: 'For a persistent itchy or flaking scalp, a pharmacist can advise.' },
  { key: 'caffeine', names: ['caffeine'], roles: ['antioxidant'], does: 'Common in eye creams and scalp products.', irritation: 'low' },
  { key: 'colorants', names: ['ci 77891', 'ci 77491', 'ci 77492', 'ci 77499', 'ci 19140', 'ci 42090', 'mica'], roles: ['texture'], does: 'Colourants and pigments.', irritation: 'low' },
  { key: 'edta', names: ['disodium edta', 'tetrasodium edta', 'sodium phytate'], roles: ['texture'], does: 'Chelating agents that keep the formula stable.', irritation: 'low' }
]

const INDEX = new Map<string, IngredientInfo>()
for (const i of INGREDIENTS) for (const n of i.names) INDEX.set(n, i)

/** Split a label's ingredient list (OCR text is messy: line breaks, "Ingredients:" headers, "may contain"). */
export function splitIngredients(text: string): string[] {
  let t = text.replace(/\r/g, '\n')
  const m = t.match(/(?:ingredients|ingrédients|inci)\s*[:：]/i)
  if (m) t = t.slice((m.index ?? 0) + m[0].length)
  t = t.replace(/\(\+\/-\)|\[\+\/-\]|may contain[:\s]*/gi, ',')
  return t
    .split(/[,;•·\n]+|\.(?=\s|$)/)
    .map((s) => s.replace(/\s+/g, ' ').replace(/^[\s*.\-–]+|[\s*.\-–]+$/g, '').trim().toLowerCase())
    .filter((s) => s.length > 1 && s.length < 80 && /[a-z]/.test(s) && !/^(net wt|warning|directions|made in|www\.|use by|\d+\s*(ml|g|oz))/.test(s))
}

export interface IngredientReport {
  ingredients: { name: string; position: number; info: IngredientInfo | null }[]
  recognised: number
  roles: Partial<Record<IngredientRole, string[]>>
  considerations: string[]
  placement: string
  sensitivityMatches: string[]
}

/** Analyse an ingredient list. `sensitivities` are only what the user chose to tell JARVIS. */
export function analyzeIngredients(text: string, sensitivities: string[] = []): IngredientReport {
  const names = splitIngredients(text)
  const ingredients = names.map((name, i) => {
    let info = INDEX.get(name) ?? null
    if (!info) for (const [k, v] of INDEX) if (k.length > 5 && k !== 'alcohol' && k !== 'ethanol' && (name.includes(k) || (name.length > 6 && k.includes(name)))) { info = v; break }
    return { name, position: i + 1, info }
  })
  const roles: IngredientReport['roles'] = {}
  for (const x of ingredients) for (const r of x.info?.roles ?? []) (roles[r] ??= []).push(x.name)
  const considerations: string[] = []
  const has = (key: string) => ingredients.find((x) => x.info?.key === key)
  if (has('fragrance') || has('essential-oils')) considerations.push('Contains fragrance or essential oils, which are a common source of sensitivity. If your skin reacts easily, a fragrance-free alternative may suit you better.')
  const fa = ingredients.filter((x) => x.info?.key === 'fragrance-allergens')
  if (fa.length) considerations.push(`Lists fragrance components (${fa.map((x) => x.name).join(', ')}) that some people are sensitive to.`)
  const acids = ingredients.filter((x) => x.info?.roles.includes('exfoliant'))
  if (acids.length) considerations.push(`Contains exfoliating acids (${acids.map((x) => x.name).join(', ')}). Introduce gradually, avoid layering several exfoliants at once, and use sunscreen during the day.`)
  if (has('retinol')) considerations.push('Contains a retinoid: use in the evening, start a few nights a week, and wear sunscreen. Avoid during pregnancy unless a clinician advises otherwise.')
  const alc = has('alcohol-denat')
  if (alc && alc.position <= 5) considerations.push('Denatured alcohol is high on the list, which can feel drying for dry or sensitive skin.')
  if (has('sls')) considerations.push('Uses strong sulfate cleansers, which some people with dry skin or curly hair find stripping.')
  if (has('mit')) considerations.push('Contains methylisothiazolinone, a known contact allergen for some people.')
  const sensitivityMatches = sensitivities
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .flatMap((s) => ingredients.filter((x) => x.name.includes(s) || x.info?.names.some((n) => n.includes(s)) || x.info?.key === s).map((x) => `${x.name} (you noted: ${s})`))
  if (sensitivityMatches.length) considerations.unshift(`Includes ingredients matching sensitivities you told JARVIS about: ${[...new Set(sensitivityMatches)].join('; ')}.`)
  const r = (k: IngredientRole) => !!roles[k]?.length
  const placement = r('sunscreen')
    ? 'A sunscreen: the last step of your morning routine, reapplied when outdoors for long periods.'
    : r('surfactant')
      ? 'A cleanser or shampoo: the first step; rinse thoroughly.'
      : r('retinoid')
        ? 'An evening treatment: apply after cleansing, before moisturiser, on dry skin.'
        : r('exfoliant')
          ? 'An exfoliating treatment: after cleansing, a few times a week to start; not on the same night as a retinoid.'
          : r('occlusive') && r('emollient')
            ? 'A moisturiser: after cleansing and any treatment, before sunscreen in the morning.'
            : r('humectant')
              ? 'A hydrating serum or toner: after cleansing, before moisturiser.'
              : r('conditioning')
                ? 'A conditioner or styling product for hair.'
                : 'Not enough recognised ingredients to place it in a routine with confidence.'
  return { ingredients, recognised: ingredients.filter((x) => x.info).length, roles, considerations, placement, sensitivityMatches }
}
