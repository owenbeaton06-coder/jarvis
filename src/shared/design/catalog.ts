// 3D Design Studio libraries: materials and objects. Objects are procedural, parametric low-poly models
// (built from boxes/cylinders by the viewport) with real-world default dimensions in metres; they are
// conceptual furniture, not specific products. Prices are rough planning ranges (CAD, before tax) used
// only for clearly-labelled estimates — never quotations.

export type MaterialKind = 'wood' | 'marble' | 'concrete' | 'glass' | 'metal' | 'stone' | 'fabric' | 'paint' | 'tile' | 'flooring' | 'grass' | 'water' | 'leather' | 'plastic'
export interface MaterialDef {
  id: string
  name: string
  kind: MaterialKind
  color: string
  roughness: number
  metalness: number
  /** Procedural texture pattern drawn by the viewport (none = plain). */
  pattern: 'none' | 'planks' | 'marble' | 'tiles' | 'concrete' | 'fabric' | 'bricks' | 'grass' | 'stone'
  opacity?: number
  /** Rough supply-and-install cost per m² (CAD) where it is a surface finish. */
  pricePerM2?: [number, number]
}

export const MATERIALS: MaterialDef[] = [
  { id: 'oak-light', name: 'Light oak', kind: 'wood', color: '#c9a77c', roughness: 0.6, metalness: 0, pattern: 'planks', pricePerM2: [60, 120] },
  { id: 'oak-dark', name: 'Dark oak', kind: 'wood', color: '#5b3b24', roughness: 0.55, metalness: 0, pattern: 'planks', pricePerM2: [70, 140] },
  { id: 'walnut', name: 'Walnut', kind: 'wood', color: '#6b4a33', roughness: 0.5, metalness: 0, pattern: 'planks', pricePerM2: [90, 170] },
  { id: 'laminate', name: 'Laminate (wood look)', kind: 'flooring', color: '#a8835c', roughness: 0.5, metalness: 0, pattern: 'planks', pricePerM2: [30, 60] },
  { id: 'vinyl-grey', name: 'Grey vinyl plank', kind: 'flooring', color: '#8d8a85', roughness: 0.6, metalness: 0, pattern: 'planks', pricePerM2: [35, 70] },
  { id: 'carpet-beige', name: 'Beige carpet', kind: 'flooring', color: '#cbbba3', roughness: 1, metalness: 0, pattern: 'fabric', pricePerM2: [35, 80] },
  { id: 'marble-white', name: 'White marble', kind: 'marble', color: '#ecebe8', roughness: 0.15, metalness: 0, pattern: 'marble', pricePerM2: [180, 400] },
  { id: 'marble-black', name: 'Black marble', kind: 'marble', color: '#22221f', roughness: 0.15, metalness: 0, pattern: 'marble', pricePerM2: [200, 450] },
  { id: 'tile-white', name: 'White ceramic tile', kind: 'tile', color: '#f2f1ee', roughness: 0.3, metalness: 0, pattern: 'tiles', pricePerM2: [60, 130] },
  { id: 'tile-grey', name: 'Grey porcelain tile', kind: 'tile', color: '#9a9a98', roughness: 0.35, metalness: 0, pattern: 'tiles', pricePerM2: [70, 150] },
  { id: 'tile-pool', name: 'Pool tile (blue)', kind: 'tile', color: '#4a8fc2', roughness: 0.25, metalness: 0, pattern: 'tiles', pricePerM2: [120, 250] },
  { id: 'concrete', name: 'Polished concrete', kind: 'concrete', color: '#a3a29e', roughness: 0.7, metalness: 0, pattern: 'concrete', pricePerM2: [50, 110] },
  { id: 'concrete-rough', name: 'Exposed concrete', kind: 'concrete', color: '#8f8e8a', roughness: 0.9, metalness: 0, pattern: 'concrete', pricePerM2: [40, 90] },
  { id: 'stone-slate', name: 'Slate stone', kind: 'stone', color: '#4f5357', roughness: 0.8, metalness: 0, pattern: 'stone', pricePerM2: [120, 260] },
  { id: 'stone-sand', name: 'Sandstone', kind: 'stone', color: '#c8b28d', roughness: 0.85, metalness: 0, pattern: 'stone', pricePerM2: [110, 240] },
  { id: 'brick-red', name: 'Red brick', kind: 'stone', color: '#8f4a37', roughness: 0.9, metalness: 0, pattern: 'bricks', pricePerM2: [130, 260] },
  { id: 'paint-white', name: 'White paint', kind: 'paint', color: '#f4f3ef', roughness: 0.9, metalness: 0, pattern: 'none', pricePerM2: [8, 18] },
  { id: 'paint-warm-grey', name: 'Warm grey paint', kind: 'paint', color: '#bdb6ac', roughness: 0.9, metalness: 0, pattern: 'none', pricePerM2: [8, 18] },
  { id: 'paint-sage', name: 'Sage green paint', kind: 'paint', color: '#9caf94', roughness: 0.9, metalness: 0, pattern: 'none', pricePerM2: [8, 18] },
  { id: 'paint-navy', name: 'Navy paint', kind: 'paint', color: '#2c3b55', roughness: 0.9, metalness: 0, pattern: 'none', pricePerM2: [8, 18] },
  { id: 'paint-charcoal', name: 'Charcoal paint', kind: 'paint', color: '#3a3b3d', roughness: 0.9, metalness: 0, pattern: 'none', pricePerM2: [8, 18] },
  { id: 'stucco-white', name: 'White stucco', kind: 'paint', color: '#ebe8e1', roughness: 0.95, metalness: 0, pattern: 'concrete', pricePerM2: [60, 120] },
  { id: 'siding-wood', name: 'Cedar siding', kind: 'wood', color: '#a0714b', roughness: 0.7, metalness: 0, pattern: 'planks', pricePerM2: [90, 180] },
  { id: 'glass-clear', name: 'Clear glass', kind: 'glass', color: '#b9d8e8', roughness: 0.05, metalness: 0, pattern: 'none', opacity: 0.35, pricePerM2: [300, 700] },
  { id: 'glass-frosted', name: 'Frosted glass', kind: 'glass', color: '#dfe8ec', roughness: 0.4, metalness: 0, pattern: 'none', opacity: 0.6 },
  { id: 'steel-brushed', name: 'Brushed steel', kind: 'metal', color: '#b4b8bc', roughness: 0.35, metalness: 0.9, pattern: 'none' },
  { id: 'metal-black', name: 'Black metal', kind: 'metal', color: '#1e1f21', roughness: 0.45, metalness: 0.7, pattern: 'none' },
  { id: 'brass', name: 'Brass', kind: 'metal', color: '#b9934d', roughness: 0.3, metalness: 0.9, pattern: 'none' },
  { id: 'fabric-grey', name: 'Grey fabric', kind: 'fabric', color: '#7c7f84', roughness: 1, metalness: 0, pattern: 'fabric' },
  { id: 'fabric-cream', name: 'Cream fabric', kind: 'fabric', color: '#e3dccd', roughness: 1, metalness: 0, pattern: 'fabric' },
  { id: 'fabric-navy', name: 'Navy velvet', kind: 'fabric', color: '#27324d', roughness: 0.9, metalness: 0, pattern: 'fabric' },
  { id: 'leather-brown', name: 'Brown leather', kind: 'leather', color: '#6e4127', roughness: 0.55, metalness: 0, pattern: 'none' },
  { id: 'plastic-white', name: 'White plastic', kind: 'plastic', color: '#efefef', roughness: 0.4, metalness: 0, pattern: 'none' },
  { id: 'grass', name: 'Lawn', kind: 'grass', color: '#5d8a3f', roughness: 1, metalness: 0, pattern: 'grass', pricePerM2: [15, 35] },
  { id: 'water', name: 'Pool water', kind: 'water', color: '#3aa6d9', roughness: 0.05, metalness: 0, pattern: 'none', opacity: 0.75 },
  { id: 'asphalt', name: 'Asphalt', kind: 'concrete', color: '#3d3e40', roughness: 0.95, metalness: 0, pattern: 'concrete', pricePerM2: [60, 110] },
  { id: 'pavers', name: 'Stone pavers', kind: 'stone', color: '#b7aa98', roughness: 0.85, metalness: 0, pattern: 'tiles', pricePerM2: [110, 220] },
  { id: 'court-maple', name: 'Sports maple', kind: 'wood', color: '#d9b582', roughness: 0.35, metalness: 0, pattern: 'planks', pricePerM2: [140, 260] },
  { id: 'roof-shingle', name: 'Asphalt shingles', kind: 'stone', color: '#3f3f42', roughness: 0.9, metalness: 0, pattern: 'tiles', pricePerM2: [55, 110] },
  { id: 'roof-metal', name: 'Standing-seam metal', kind: 'metal', color: '#3a4047', roughness: 0.4, metalness: 0.6, pattern: 'planks', pricePerM2: [110, 220] },
  { id: 'roof-tile', name: 'Clay roof tile', kind: 'stone', color: '#a6553b', roughness: 0.8, metalness: 0, pattern: 'tiles', pricePerM2: [120, 240] }
]
export const MATERIAL = Object.fromEntries(MATERIALS.map((m) => [m.id, m])) as Record<string, MaterialDef>

/** Procedural shapes the viewport knows how to build (each from simple primitives). */
export type Shape = 'box' | 'bed' | 'sofa' | 'chair' | 'table' | 'desk' | 'wardrobe' | 'cabinet' | 'counter' | 'island' | 'fridge' | 'stove' | 'sink' | 'toilet' | 'bathtub' | 'shower' | 'vanity' | 'lamp_floor' | 'lamp_ceiling' | 'tv' | 'shelf' | 'plant' | 'tree' | 'rug' | 'curtain' | 'artwork' | 'pool' | 'fence' | 'hoop' | 'car' | 'screen' | 'seat_row' | 'bbq' | 'lounger' | 'umbrella' | 'bench' | 'cylinder' | 'imported'

export type ObjCategory = 'Beds' | 'Sofas' | 'Chairs' | 'Tables' | 'Desks' | 'Wardrobes' | 'Storage' | 'Lighting' | 'Electronics' | 'Kitchen' | 'Bathroom' | 'Decor' | 'Outdoor' | 'Sports' | 'Vehicles' | 'Basic shapes'
export interface ObjectDef {
  id: string
  name: string
  category: ObjCategory
  shape: Shape
  /** Width (x), depth (z), height (y) in metres. */
  size: [number, number, number]
  material: string
  /** Secondary material (legs, frame…). */
  material2?: string
  price?: [number, number]
  tags?: string[]
  /** Emits light (lamps). */
  light?: boolean
}

export const OBJECTS: ObjectDef[] = [
  { id: 'bed-king', name: 'King bed', category: 'Beds', shape: 'bed', size: [1.95, 2.1, 1.0], material: 'fabric-cream', material2: 'walnut', price: [900, 3000] },
  { id: 'bed-queen', name: 'Queen bed', category: 'Beds', shape: 'bed', size: [1.6, 2.1, 1.0], material: 'fabric-grey', material2: 'oak-light', price: [600, 2200] },
  { id: 'bed-single', name: 'Single bed', category: 'Beds', shape: 'bed', size: [1.0, 2.0, 0.9], material: 'fabric-cream', material2: 'oak-light', price: [300, 1000] },
  { id: 'sofa-3', name: 'Three-seat sofa', category: 'Sofas', shape: 'sofa', size: [2.2, 0.95, 0.85], material: 'fabric-grey', material2: 'metal-black', price: [900, 3500] },
  { id: 'sofa-l', name: 'Sectional sofa', category: 'Sofas', shape: 'sofa', size: [2.9, 1.7, 0.85], material: 'fabric-cream', material2: 'metal-black', price: [1800, 6000], tags: ['l-shape'] },
  { id: 'sofa-2', name: 'Loveseat', category: 'Sofas', shape: 'sofa', size: [1.6, 0.9, 0.85], material: 'fabric-navy', material2: 'walnut', price: [600, 2200] },
  { id: 'armchair', name: 'Armchair', category: 'Chairs', shape: 'sofa', size: [0.85, 0.85, 0.85], material: 'leather-brown', material2: 'walnut', price: [400, 1800] },
  { id: 'chair-dining', name: 'Dining chair', category: 'Chairs', shape: 'chair', size: [0.48, 0.52, 0.9], material: 'oak-light', material2: 'fabric-grey', price: [100, 450] },
  { id: 'chair-office', name: 'Office chair', category: 'Chairs', shape: 'chair', size: [0.65, 0.65, 1.15], material: 'metal-black', material2: 'fabric-grey', price: [200, 1200] },
  { id: 'stool', name: 'Bar stool', category: 'Chairs', shape: 'chair', size: [0.42, 0.42, 0.75], material: 'metal-black', material2: 'leather-brown', price: [90, 350] },
  { id: 'table-dining', name: 'Dining table (6)', category: 'Tables', shape: 'table', size: [1.9, 0.95, 0.76], material: 'walnut', material2: 'metal-black', price: [600, 3000] },
  { id: 'table-coffee', name: 'Coffee table', category: 'Tables', shape: 'table', size: [1.2, 0.6, 0.42], material: 'oak-light', material2: 'metal-black', price: [150, 900] },
  { id: 'table-side', name: 'Side table', category: 'Tables', shape: 'table', size: [0.5, 0.5, 0.55], material: 'marble-white', material2: 'brass', price: [80, 500] },
  { id: 'nightstand', name: 'Nightstand', category: 'Storage', shape: 'cabinet', size: [0.5, 0.42, 0.55], material: 'walnut', price: [120, 600] },
  { id: 'desk', name: 'Desk', category: 'Desks', shape: 'desk', size: [1.5, 0.7, 0.75], material: 'oak-light', material2: 'metal-black', price: [250, 1500] },
  { id: 'desk-standing', name: 'Standing desk', category: 'Desks', shape: 'desk', size: [1.6, 0.8, 1.05], material: 'walnut', material2: 'metal-black', price: [500, 1800] },
  { id: 'wardrobe', name: 'Wardrobe', category: 'Wardrobes', shape: 'wardrobe', size: [1.8, 0.6, 2.2], material: 'oak-light', price: [600, 3000] },
  { id: 'dresser', name: 'Dresser', category: 'Storage', shape: 'cabinet', size: [1.4, 0.5, 0.85], material: 'walnut', price: [400, 1800] },
  { id: 'bookshelf', name: 'Bookshelf', category: 'Storage', shape: 'shelf', size: [1.0, 0.35, 2.0], material: 'oak-light', price: [150, 900] },
  { id: 'tv-unit', name: 'TV unit', category: 'Storage', shape: 'cabinet', size: [1.8, 0.45, 0.5], material: 'walnut', price: [300, 1500] },
  { id: 'lamp-floor', name: 'Floor lamp', category: 'Lighting', shape: 'lamp_floor', size: [0.4, 0.4, 1.6], material: 'brass', material2: 'fabric-cream', price: [80, 600], light: true },
  { id: 'lamp-ceiling', name: 'Ceiling light', category: 'Lighting', shape: 'lamp_ceiling', size: [0.5, 0.5, 0.3], material: 'brass', material2: 'glass-frosted', price: [80, 900], light: true },
  { id: 'pendant', name: 'Pendant light', category: 'Lighting', shape: 'lamp_ceiling', size: [0.35, 0.35, 0.8], material: 'metal-black', material2: 'glass-frosted', price: [90, 700], light: true },
  { id: 'tv', name: 'Television 65"', category: 'Electronics', shape: 'tv', size: [1.45, 0.08, 0.85], material: 'metal-black', price: [700, 3000] },
  { id: 'cinema-screen', name: 'Projection screen', category: 'Electronics', shape: 'screen', size: [4.0, 0.1, 2.3], material: 'plastic-white', material2: 'metal-black', price: [600, 4000] },
  { id: 'cinema-seats', name: 'Cinema seating row (4)', category: 'Electronics', shape: 'seat_row', size: [3.4, 1.0, 1.0], material: 'leather-brown', price: [3000, 12000] },
  { id: 'counter', name: 'Kitchen counter (run)', category: 'Kitchen', shape: 'counter', size: [3.0, 0.65, 0.92], material: 'oak-light', material2: 'marble-white', price: [3000, 15000] },
  { id: 'island', name: 'Kitchen island', category: 'Kitchen', shape: 'island', size: [2.2, 1.0, 0.92], material: 'walnut', material2: 'marble-white', price: [2500, 12000] },
  { id: 'fridge', name: 'Refrigerator', category: 'Kitchen', shape: 'fridge', size: [0.9, 0.75, 1.8], material: 'steel-brushed', price: [1500, 6000] },
  { id: 'stove', name: 'Range', category: 'Kitchen', shape: 'stove', size: [0.76, 0.65, 0.92], material: 'steel-brushed', price: [1000, 5000] },
  { id: 'sink-kitchen', name: 'Kitchen sink', category: 'Kitchen', shape: 'sink', size: [0.8, 0.5, 0.92], material: 'steel-brushed', price: [300, 1500] },
  { id: 'toilet', name: 'Toilet', category: 'Bathroom', shape: 'toilet', size: [0.4, 0.7, 0.8], material: 'plastic-white', price: [250, 1200] },
  { id: 'bathtub', name: 'Bathtub', category: 'Bathroom', shape: 'bathtub', size: [1.7, 0.8, 0.6], material: 'plastic-white', price: [600, 4000] },
  { id: 'shower', name: 'Glass shower', category: 'Bathroom', shape: 'shower', size: [1.0, 1.0, 2.1], material: 'glass-clear', material2: 'tile-white', price: [1200, 5000] },
  { id: 'vanity', name: 'Vanity with basin', category: 'Bathroom', shape: 'vanity', size: [1.2, 0.5, 0.85], material: 'walnut', material2: 'marble-white', price: [500, 3000] },
  { id: 'rug', name: 'Rug', category: 'Decor', shape: 'rug', size: [2.4, 1.7, 0.02], material: 'fabric-cream', price: [150, 1500] },
  { id: 'plant', name: 'Potted plant', category: 'Decor', shape: 'plant', size: [0.5, 0.5, 1.2], material: 'grass', material2: 'concrete', price: [40, 300] },
  { id: 'artwork', name: 'Wall artwork', category: 'Decor', shape: 'artwork', size: [1.0, 0.04, 0.7], material: 'fabric-navy', material2: 'oak-light', price: [80, 2000] },
  { id: 'curtains', name: 'Curtains', category: 'Decor', shape: 'curtain', size: [2.0, 0.1, 2.4], material: 'fabric-cream', price: [100, 800] },
  { id: 'tree', name: 'Tree', category: 'Outdoor', shape: 'tree', size: [3.0, 3.0, 6.0], material: 'grass', material2: 'walnut', price: [200, 1500] },
  { id: 'hedge', name: 'Hedge', category: 'Outdoor', shape: 'box', size: [3.0, 0.8, 1.2], material: 'grass', price: [150, 800] },
  { id: 'pool', name: 'Swimming pool', category: 'Outdoor', shape: 'pool', size: [10, 5, 1.5], material: 'water', material2: 'tile-pool', price: [60000, 150000] },
  { id: 'fence', name: 'Fence section', category: 'Outdoor', shape: 'fence', size: [5, 0.1, 1.8], material: 'siding-wood', price: [300, 1200] },
  { id: 'patio', name: 'Patio slab', category: 'Outdoor', shape: 'box', size: [6, 4, 0.1], material: 'pavers', price: [4000, 12000] },
  { id: 'driveway', name: 'Driveway', category: 'Outdoor', shape: 'box', size: [6, 10, 0.05], material: 'asphalt', price: [5000, 15000] },
  { id: 'outdoor-kitchen', name: 'Outdoor kitchen', category: 'Outdoor', shape: 'bbq', size: [3.0, 0.8, 0.95], material: 'stone-slate', material2: 'steel-brushed', price: [8000, 40000] },
  { id: 'lounger', name: 'Pool lounger', category: 'Outdoor', shape: 'lounger', size: [0.7, 2.0, 0.4], material: 'plastic-white', price: [150, 800] },
  { id: 'umbrella', name: 'Patio umbrella', category: 'Outdoor', shape: 'umbrella', size: [2.6, 2.6, 2.5], material: 'fabric-cream', material2: 'metal-black', price: [150, 900] },
  { id: 'bench', name: 'Garden bench', category: 'Outdoor', shape: 'bench', size: [1.5, 0.6, 0.85], material: 'siding-wood', material2: 'metal-black', price: [200, 900] },
  { id: 'hoop', name: 'Basketball hoop', category: 'Sports', shape: 'hoop', size: [1.8, 1.2, 3.95], material: 'metal-black', material2: 'glass-clear', price: [1500, 8000] },
  { id: 'court-lines', name: 'Court floor marking', category: 'Sports', shape: 'rug', size: [15, 14, 0.01], material: 'court-maple', price: [0, 0] },
  { id: 'car', name: 'Car (placeholder)', category: 'Vehicles', shape: 'car', size: [1.9, 4.7, 1.45], material: 'steel-brushed', material2: 'metal-black' },
  { id: 'box', name: 'Box', category: 'Basic shapes', shape: 'box', size: [1, 1, 1], material: 'paint-white' },
  { id: 'cylinder', name: 'Cylinder', category: 'Basic shapes', shape: 'cylinder', size: [1, 1, 1], material: 'paint-white' },
  { id: 'imported', name: 'Imported model', category: 'Basic shapes', shape: 'imported', size: [1, 1, 1], material: 'paint-white' }
]
export const OBJECT = Object.fromEntries(OBJECTS.map((o) => [o.id, o])) as Record<string, ObjectDef>
