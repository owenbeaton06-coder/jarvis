// WORLD SIMULATOR — shared data definitions and the simulation engine (pure, tested).
// Real data: World Bank World Development Indicators + Worldwide Governance Indicators (fetched, with year
// and source), commodity prices (market data). Model: a documented annual macro-demographic model —
// trend baselines from each country's own history; scenario shocks transmitted by published rules of
// thumb whose ranges are sampled in a Monte Carlo (uncertainty bands); trade spillovers between
// countries from a gravity model. Everything the model assumes is listed with the result. Projections are
// hypothetical model outputs, never facts.

import { compileModule, moduleTitle, type ChannelItem, type ModuleShock } from './wsim/modules'

/** Saved with every result, so an old scenario says which model produced it. */
export const MODEL_VERSION = '2.0'

export interface IndicatorDef {
  key: string
  code: string
  label: string
  unit: string
  group: 'economy' | 'trade' | 'demography' | 'geography' | 'governance' | 'technology' | 'development' | 'environment' | 'resources'
  /** Ratio/rates are not summed across regions. */
  kind: 'level' | 'rate'
  /** Our World in Data grapher file (slug, value column) instead of a World Bank code. */
  owid?: [string, string]
  origin?: string
}
const WDI = 'World Bank — World Development Indicators'
export const INDICATORS: IndicatorDef[] = [
  { key: 'gdp', code: 'NY.GDP.MKTP.CD', label: 'GDP', unit: 'US$', group: 'economy', kind: 'level' },
  { key: 'gdpGrowth', code: 'NY.GDP.MKTP.KD.ZG', label: 'GDP growth', unit: '%', group: 'economy', kind: 'rate' },
  { key: 'gdpPc', code: 'NY.GDP.PCAP.CD', label: 'GDP per person', unit: 'US$', group: 'economy', kind: 'rate' },
  { key: 'inflation', code: 'FP.CPI.TOTL.ZG', label: 'Inflation', unit: '%', group: 'economy', kind: 'rate' },
  { key: 'lendingRate', code: 'FR.INR.LEND', label: 'Lending interest rate', unit: '%', group: 'economy', kind: 'rate' },
  { key: 'unemployment', code: 'SL.UEM.TOTL.ZS', label: 'Unemployment', unit: '%', group: 'economy', kind: 'rate' },
  { key: 'debt', code: 'GC.DOD.TOTL.GD.ZS', label: 'Central government debt', unit: '% of GDP', group: 'economy', kind: 'rate' },
  { key: 'fx', code: 'PA.NUS.FCRF', label: 'Exchange rate', unit: 'local currency per US$', group: 'economy', kind: 'rate' },
  { key: 'fdi', code: 'BX.KLT.DINV.WD.GD.ZS', label: 'Foreign direct investment, net inflows', unit: '% of GDP', group: 'economy', kind: 'rate' },
  { key: 'exports', code: 'NE.EXP.GNFS.ZS', label: 'Exports', unit: '% of GDP', group: 'trade', kind: 'rate' },
  { key: 'imports', code: 'NE.IMP.GNFS.ZS', label: 'Imports', unit: '% of GDP', group: 'trade', kind: 'rate' },
  { key: 'fuelExp', code: 'TX.VAL.FUEL.ZS.UN', label: 'Fuel exports', unit: '% of merchandise exports', group: 'trade', kind: 'rate' },
  { key: 'fuelImp', code: 'TM.VAL.FUEL.ZS.UN', label: 'Fuel imports', unit: '% of merchandise imports', group: 'trade', kind: 'rate' },
  { key: 'metalExp', code: 'TX.VAL.MMTL.ZS.UN', label: 'Ores and metals exports', unit: '% of merchandise exports', group: 'trade', kind: 'rate' },
  { key: 'metalImp', code: 'TM.VAL.MMTL.ZS.UN', label: 'Ores and metals imports', unit: '% of merchandise imports', group: 'trade', kind: 'rate' },
  { key: 'foodExp', code: 'TX.VAL.FOOD.ZS.UN', label: 'Food exports', unit: '% of merchandise exports', group: 'trade', kind: 'rate' },
  { key: 'foodImp', code: 'TM.VAL.FOOD.ZS.UN', label: 'Food imports', unit: '% of merchandise imports', group: 'trade', kind: 'rate' },
  { key: 'population', code: 'SP.POP.TOTL', label: 'Population', unit: 'people', group: 'demography', kind: 'level' },
  { key: 'popGrowth', code: 'SP.POP.GROW', label: 'Population growth', unit: '%', group: 'demography', kind: 'rate' },
  { key: 'birthRate', code: 'SP.DYN.CBRT.IN', label: 'Birth rate', unit: 'per 1,000 people', group: 'demography', kind: 'rate' },
  { key: 'deathRate', code: 'SP.DYN.CDRT.IN', label: 'Death rate', unit: 'per 1,000 people', group: 'demography', kind: 'rate' },
  { key: 'migration', code: 'SM.POP.NETM', label: 'Net migration', unit: 'people per year', group: 'demography', kind: 'level' },
  { key: 'age0014', code: 'SP.POP.0014.TO.ZS', label: 'Population aged 0–14', unit: '%', group: 'demography', kind: 'rate' },
  { key: 'age65', code: 'SP.POP.65UP.TO.ZS', label: 'Population aged 65+', unit: '%', group: 'demography', kind: 'rate' },
  { key: 'urban', code: 'SP.URB.TOTL.IN.ZS', label: 'Urban population', unit: '%', group: 'demography', kind: 'rate' },
  { key: 'labour', code: 'SL.TLF.TOTL.IN', label: 'Labour force', unit: 'people', group: 'demography', kind: 'level' },
  { key: 'density', code: 'EN.POP.DNST', label: 'Population density', unit: 'people per km²', group: 'geography', kind: 'rate' },
  { key: 'resourceRents', code: 'NY.GDP.TOTL.RT.ZS', label: 'Natural resource rents', unit: '% of GDP', group: 'geography', kind: 'rate' },
  { key: 'forest', code: 'AG.LND.FRST.ZS', label: 'Forest area', unit: '% of land', group: 'geography', kind: 'rate' },
  { key: 'electricity', code: 'EG.ELC.ACCS.ZS', label: 'Access to electricity', unit: '% of population', group: 'geography', kind: 'rate' },
  { key: 'internet', code: 'IT.NET.USER.ZS', label: 'Internet users', unit: '% of population', group: 'geography', kind: 'rate' },
  { key: 'stability', code: 'GOV_WGI_PV.EST', label: 'Political stability', unit: 'WGI estimate (−2.5 to +2.5)', group: 'governance', kind: 'rate' },
  { key: 'govEffect', code: 'GOV_WGI_GE.EST', label: 'Government effectiveness', unit: 'WGI estimate (−2.5 to +2.5)', group: 'governance', kind: 'rate' },
  { key: 'tax', code: 'GC.TAX.TOTL.GD.ZS', label: 'Tax revenue (central government)', unit: '% of GDP', group: 'economy', kind: 'rate' },
  { key: 'govSpend', code: 'GC.XPN.TOTL.GD.ZS', label: 'Government expense', unit: '% of GDP', group: 'economy', kind: 'rate' },
  { key: 'investment', code: 'NE.GDI.TOTL.ZS', label: 'Gross capital formation', unit: '% of GDP', group: 'economy', kind: 'rate' },
  { key: 'gdpPpp', code: 'NY.GDP.MKTP.PP.CD', label: 'GDP at purchasing-power parity', unit: 'intl $', group: 'economy', kind: 'level' },
  { key: 'military', code: 'MS.MIL.XPND.GD.ZS', label: 'Military expenditure', unit: '% of GDP', group: 'economy', kind: 'rate' },
  { key: 'manufShare', code: 'NV.IND.MANF.ZS', label: 'Manufacturing', unit: '% of GDP', group: 'technology', kind: 'rate' },
  { key: 'manufValue', code: 'NV.IND.MANF.CD', label: 'Manufacturing value added', unit: 'US$', group: 'technology', kind: 'level' },
  { key: 'rnd', code: 'GB.XPD.RSDV.GD.ZS', label: 'R&D spending', unit: '% of GDP', group: 'technology', kind: 'rate' },
  { key: 'patents', code: 'IP.PAT.RESD', label: 'Patent applications by residents', unit: 'applications', group: 'technology', kind: 'level' },
  { key: 'hightech', code: 'TX.VAL.TECH.MF.ZS', label: 'High-tech exports', unit: '% of manufactured exports', group: 'technology', kind: 'rate' },
  { key: 'education', code: 'SE.XPD.TOTL.GD.ZS', label: 'Public education spending', unit: '% of GDP', group: 'development', kind: 'rate' },
  { key: 'health', code: 'SH.XPD.CHEX.GD.ZS', label: 'Health spending', unit: '% of GDP', group: 'development', kind: 'rate' },
  { key: 'lifeExp', code: 'SP.DYN.LE00.IN', label: 'Life expectancy', unit: 'years', group: 'development', kind: 'rate' },
  { key: 'secondary', code: 'SE.SEC.ENRR', label: 'Secondary school enrolment', unit: '% gross', group: 'development', kind: 'rate' },
  { key: 'humanCapital', code: 'HD.HCI.OVRL', label: 'Human Capital Index', unit: '0 to 1', group: 'development', kind: 'rate' },
  { key: 'logistics', code: 'LP.LPI.OVRL.XQ', label: 'Logistics performance', unit: '1 to 5', group: 'development', kind: 'rate' },
  { key: 'agriShare', code: 'NV.AGR.TOTL.ZS', label: 'Agriculture, forestry and fishing', unit: '% of GDP', group: 'environment', kind: 'rate' },
  { key: 'agriJobs', code: 'SL.AGR.EMPL.ZS', label: 'Employment in agriculture', unit: '% of employment', group: 'environment', kind: 'rate' },
  { key: 'arable', code: 'AG.LND.ARBL.ZS', label: 'Arable land', unit: '% of land', group: 'environment', kind: 'rate' },
  { key: 'waterStress', code: 'ER.H2O.FWST.ZS', label: 'Water stress (withdrawal ÷ available)', unit: '%', group: 'environment', kind: 'rate' },
  { key: 'lowland', code: 'EN.POP.EL5M.ZS', label: 'People living below 5 m elevation', unit: '% of population', group: 'environment', kind: 'rate' },
  { key: 'co2pc', code: 'EN.GHG.CO2.PC.CE.AR5', label: 'CO₂ emissions per person', unit: 't CO₂', group: 'environment', kind: 'rate' },
  { key: 'renewables', code: 'EG.FEC.RNEW.ZS', label: 'Renewable energy', unit: '% of final energy', group: 'environment', kind: 'rate' },
  { key: 'landArea', code: 'AG.LND.TOTL.K2', label: 'Land area', unit: 'km²', group: 'geography', kind: 'level' },
  { key: 'energyImports', code: 'EG.IMP.CONS.ZS', label: 'Net energy imports', unit: '% of energy use', group: 'resources', kind: 'rate' },
  { key: 'oilRents', code: 'NY.GDP.PETR.RT.ZS', label: 'Oil rents', unit: '% of GDP', group: 'resources', kind: 'rate' },
  { key: 'gasRents', code: 'NY.GDP.NGAS.RT.ZS', label: 'Natural gas rents', unit: '% of GDP', group: 'resources', kind: 'rate' },
  { key: 'mineralRents', code: 'NY.GDP.MINR.RT.ZS', label: 'Mineral rents', unit: '% of GDP', group: 'resources', kind: 'rate' },
  { key: 'coalRents', code: 'NY.GDP.COAL.RT.ZS', label: 'Coal rents', unit: '% of GDP', group: 'resources', kind: 'rate' },
  { key: 'oilReserves', code: 'OWID/oil-proved-reserves', label: 'Proved oil reserves', unit: 'm³', group: 'resources', kind: 'level', owid: ['oil-proved-reserves', 'oil_reserves_m3'], origin: 'Energy Institute Statistical Review of World Energy, via Our World in Data' },
  { key: 'gasReserves', code: 'OWID/natural-gas-proved-reserves', label: 'Proved natural-gas reserves', unit: 'm³', group: 'resources', kind: 'level', owid: ['natural-gas-proved-reserves', 'gas_reserves_m3'], origin: 'Energy Institute Statistical Review of World Energy, via Our World in Data' },
  { key: 'coalReserves', code: 'OWID/coal-proved-reserves', label: 'Proved coal reserves', unit: 't', group: 'resources', kind: 'level', owid: ['coal-proved-reserves', 'coal_reserves_tonnes'], origin: 'Energy Institute Statistical Review of World Energy, via Our World in Data' },
  { key: 'lithium', code: 'OWID/lithium-production', label: 'Lithium mine production', unit: 't', group: 'resources', kind: 'level', owid: ['lithium-production', 'lithium_production_kt'], origin: 'Energy Institute / USGS, via Our World in Data' }
]
export const INDICATOR_SOURCE = (code: string) => INDICATORS.find((i) => i.code === code)?.origin ?? (code.startsWith('GOV_WGI') ? 'World Bank — Worldwide Governance Indicators' : WDI)
export const IND = Object.fromEntries(INDICATORS.map((i) => [i.key, i])) as Record<string, IndicatorDef>

export const COMMODITIES = [
  { id: 'oil', label: 'Brent crude oil', symbol: 'BZ=F', unit: 'US$/barrel', trade: ['fuelExp', 'fuelImp'], weight: 1 },
  { id: 'gas', label: 'Natural gas (Henry Hub)', symbol: 'NG=F', unit: 'US$/MMBtu', trade: ['fuelExp', 'fuelImp'], weight: 0.35 },
  { id: 'metals', label: 'Copper', symbol: 'HG=F', unit: 'US$/lb', trade: ['metalExp', 'metalImp'], weight: 1 },
  { id: 'food', label: 'Wheat', symbol: 'ZW=F', unit: 'US¢/bushel', trade: ['foodExp', 'foodImp'], weight: 1 },
  { id: 'gold', label: 'Gold', symbol: 'GC=F', unit: 'US$/oz', trade: ['metalExp', 'metalImp'], weight: 0.3 }
] as const
export type CommodityId = (typeof COMMODITIES)[number]['id']

export interface CountryMeta {
  iso3: string
  iso2: string
  name: string
  region: string
  income: string
  capital: string
  lat: number | null
  lon: number | null
}

/** Membership reference lists (compiled from the organisations' official pages; may lag the latest changes). */
export const ORGANIZATIONS: { id: string; name: string; kind: 'trade' | 'alliance' | 'forum' | 'cartel'; members: string[] }[] = [
  { id: 'EU', name: 'European Union', kind: 'trade', members: ['AUT', 'BEL', 'BGR', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN', 'FRA', 'DEU', 'GRC', 'HUN', 'IRL', 'ITA', 'LVA', 'LTU', 'LUX', 'MLT', 'NLD', 'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE'] },
  { id: 'NATO', name: 'NATO', kind: 'alliance', members: ['ALB', 'BEL', 'BGR', 'CAN', 'HRV', 'CZE', 'DNK', 'EST', 'FIN', 'FRA', 'DEU', 'GRC', 'HUN', 'ISL', 'ITA', 'LVA', 'LTU', 'LUX', 'MNE', 'NLD', 'MKD', 'NOR', 'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE', 'TUR', 'GBR', 'USA'] },
  { id: 'G7', name: 'G7', kind: 'forum', members: ['CAN', 'FRA', 'DEU', 'ITA', 'JPN', 'GBR', 'USA'] },
  { id: 'G20', name: 'G20 (country members)', kind: 'forum', members: ['ARG', 'AUS', 'BRA', 'CAN', 'CHN', 'FRA', 'DEU', 'IND', 'IDN', 'ITA', 'JPN', 'KOR', 'MEX', 'RUS', 'SAU', 'ZAF', 'TUR', 'GBR', 'USA'] },
  { id: 'USMCA', name: 'USMCA / CUSMA', kind: 'trade', members: ['USA', 'CAN', 'MEX'] },
  { id: 'ASEAN', name: 'ASEAN', kind: 'trade', members: ['BRN', 'KHM', 'IDN', 'LAO', 'MYS', 'MMR', 'PHL', 'SGP', 'THA', 'VNM', 'TLS'] },
  { id: 'MERCOSUR', name: 'Mercosur (full members)', kind: 'trade', members: ['ARG', 'BRA', 'PRY', 'URY', 'BOL'] },
  { id: 'CPTPP', name: 'CPTPP', kind: 'trade', members: ['AUS', 'BRN', 'CAN', 'CHL', 'JPN', 'MYS', 'MEX', 'NZL', 'PER', 'SGP', 'VNM', 'GBR'] },
  { id: 'EFTA', name: 'EFTA', kind: 'trade', members: ['ISL', 'LIE', 'NOR', 'CHE'] },
  { id: 'GCC', name: 'Gulf Cooperation Council', kind: 'trade', members: ['BHR', 'KWT', 'OMN', 'QAT', 'SAU', 'ARE'] },
  { id: 'OPEC', name: 'OPEC', kind: 'cartel', members: ['DZA', 'COG', 'GNQ', 'GAB', 'IRN', 'IRQ', 'KWT', 'LBY', 'NGA', 'SAU', 'ARE', 'VEN'] },
  { id: 'BRICS', name: 'BRICS', kind: 'forum', members: ['BRA', 'RUS', 'IND', 'CHN', 'ZAF', 'EGY', 'ETH', 'IRN', 'ARE', 'IDN'] },
  { id: 'SCO', name: 'Shanghai Cooperation Organisation', kind: 'alliance', members: ['CHN', 'IND', 'IRN', 'KAZ', 'KGZ', 'PAK', 'RUS', 'TJK', 'UZB', 'BLR'] }
]

/** Maritime chokepoints. Trade shares are published estimates (UNCTAD, US EIA) and used as model assumptions. */
export const CHOKEPOINTS: { id: string; name: string; lat: number; lon: number; tradeShare: number; oilShare: number; exposure: Record<string, number>; oilShock: [number, number, number]; note: string }[] = [
  { id: 'suez', name: 'Suez Canal', lat: 30.6, lon: 32.3, tradeShare: 12, oilShare: 9, exposure: { 'Europe & Central Asia': 1, 'Middle East, North Africa, Afghanistan & Pakistan': 0.9, 'East Asia & Pacific': 0.6, 'South Asia': 0.6, 'Sub-Saharan Africa': 0.3, 'North America': 0.2, 'Latin America & Caribbean': 0.1 }, oilShock: [3, 8, 20], note: '~12% of world trade (UNCTAD); ships reroute around the Cape of Good Hope (+10–14 days).' },
  { id: 'hormuz', name: 'Strait of Hormuz', lat: 26.6, lon: 56.3, tradeShare: 3, oilShare: 20, exposure: { 'Middle East, North Africa, Afghanistan & Pakistan': 1, 'East Asia & Pacific': 0.7, 'South Asia': 0.8, 'Europe & Central Asia': 0.3, 'Sub-Saharan Africa': 0.2, 'North America': 0.1, 'Latin America & Caribbean': 0.1 }, oilShock: [30, 60, 120], note: '~20% of world oil and ~20% of LNG trade (US EIA); few alternative routes.' },
  { id: 'malacca', name: 'Strait of Malacca', lat: 2.5, lon: 101.5, tradeShare: 25, oilShare: 23, exposure: { 'East Asia & Pacific': 1, 'South Asia': 0.6, 'Middle East, North Africa, Afghanistan & Pakistan': 0.5, 'Europe & Central Asia': 0.3, 'Sub-Saharan Africa': 0.2, 'North America': 0.2, 'Latin America & Caribbean': 0.1 }, oilShock: [5, 15, 35], note: '~25% of traded goods (UNCTAD); rerouting via Lombok/Sunda adds days.' },
  { id: 'panama', name: 'Panama Canal', lat: 9.1, lon: -79.7, tradeShare: 5, oilShare: 1, exposure: { 'Latin America & Caribbean': 1, 'North America': 0.6, 'East Asia & Pacific': 0.4, 'Europe & Central Asia': 0.1, 'South Asia': 0.05, 'Middle East, North Africa, Afghanistan & Pakistan': 0.05, 'Sub-Saharan Africa': 0.05 }, oilShock: [0, 1, 4], note: '~5% of world trade; US–Asia and west-coast South America routes.' },
  { id: 'babelmandeb', name: 'Bab-el-Mandeb', lat: 12.6, lon: 43.3, tradeShare: 10, oilShare: 9, exposure: { 'Europe & Central Asia': 0.9, 'Middle East, North Africa, Afghanistan & Pakistan': 1, 'East Asia & Pacific': 0.5, 'South Asia': 0.5, 'Sub-Saharan Africa': 0.5, 'North America': 0.15, 'Latin America & Caribbean': 0.05 }, oilShock: [3, 7, 18], note: 'Southern entrance to the Red Sea and Suez route (~10% of trade).' },
  { id: 'bosporus', name: 'Turkish Straits (Bosporus)', lat: 41.1, lon: 29.05, tradeShare: 3, oilShare: 3, exposure: { 'Europe & Central Asia': 1, 'Middle East, North Africa, Afghanistan & Pakistan': 0.5, 'Sub-Saharan Africa': 0.2, 'South Asia': 0.1, 'East Asia & Pacific': 0.05, 'North America': 0.02, 'Latin America & Caribbean': 0.02 }, oilShock: [2, 5, 12], note: 'Black Sea grain and oil exports (Russia, Ukraine, Kazakhstan).' }
]

// ---------------------------------------------------------------- scenarios
export type Shock =
  | { type: 'growth'; countries: string[]; delta: number; years: number }
  | { type: 'commodity'; commodity: CommodityId; change: number; years: number }
  | { type: 'fta'; a: string[]; b: string[] }
  | { type: 'sanctions'; a: string[]; b: string[]; severity: number }
  | { type: 'birthRate'; countries: string[] | 'world'; change: number }
  | { type: 'chokepoint'; route: string; years: number }
  | { type: 'rate'; countries: string[]; delta: number; years: number }
  | { type: 'currency'; countries: string[]; change: number }
  | { type: 'fiscal'; countries: string[]; delta: number; years: number }
  | { type: 'migration'; countries: string[]; delta: number }
  | { type: 'stability'; countries: string[]; delta: number }
  | ModuleShock
export type ShockType = Shock['type']
export const SHOCK_LABEL: Record<ShockType, string> = { growth: 'GDP growth change', commodity: 'Commodity price change', fta: 'Free-trade agreement', sanctions: 'Sanctions', birthRate: 'Birth-rate change', chokepoint: 'Shipping route closed', rate: 'Interest-rate change', currency: 'Currency move', fiscal: 'Government spending change', migration: 'Migration change', stability: 'Political stability change', module: 'Simulation module' }

export interface ScenarioSpec {
  name: string
  horizon: number
  runs: number
  shocks: Shock[]
  /** Countries to report in detail (all are simulated). */
  focus: string[]
  /** Project the current path with its own uncertainty instead of testing a change. */
  baseline?: boolean
}

export const PRESETS: { id: string; title: string; spec: ScenarioSpec }[] = [
  { id: 'canada-growth', title: 'What if Canada’s GDP growth doubled?', spec: { name: 'Canada’s growth doubles', horizon: 10, runs: 200, focus: ['CAN', 'USA', 'MEX'], shocks: [{ type: 'growth', countries: ['CAN'], delta: 1.5, years: 10 }] } },
  { id: 'oil-40', title: 'What if oil prices dropped by 40%?', spec: { name: 'Oil price −40%', horizon: 5, runs: 200, focus: ['SAU', 'RUS', 'NOR', 'CAN', 'USA', 'CHN', 'IND', 'JPN', 'DEU'], shocks: [{ type: 'commodity', commodity: 'oil', change: -40, years: 5 }] } },
  { id: 'fta', title: 'What if Canada and India signed a free-trade agreement?', spec: { name: 'Canada–India free-trade agreement', horizon: 10, runs: 200, focus: ['CAN', 'IND'], shocks: [{ type: 'fta', a: ['CAN'], b: ['IND'] }] } },
  { id: 'births', title: 'What if global birth rates declined by 20%?', spec: { name: 'Global birth rates −20%', horizon: 30, runs: 150, focus: ['CHN', 'IND', 'NGA', 'USA', 'JPN', 'BRA'], shocks: [{ type: 'birthRate', countries: 'world', change: -20 }] } },
  { id: 'suez', title: 'What if the Suez Canal closed for a year?', spec: { name: 'Suez Canal closed for 1 year', horizon: 5, runs: 200, focus: ['EGY', 'DEU', 'ITA', 'CHN', 'IND', 'SAU'], shocks: [{ type: 'chokepoint', route: 'suez', years: 1 }] } }
]

// ---------------------------------------------------------------- data
export type Series = Record<number, number>
export interface Dataset {
  countries: CountryMeta[]
  /** values[iso3][indicatorKey][year] */
  values: Record<string, Record<string, Series>>
  commodity: Record<string, { price: number | null; at: string | null }>
  /** Observed export values by partner (US$), latest reported year (WITS / UN Comtrade). */
  trade?: Record<string, Record<string, number>>
  /** IMF World Economic Outlook series, including its near-term projections. */
  imf?: Record<string, { growth?: Series; inflation?: Series; debt?: Series }>
  /** A user-made world: every value is invented by the user. */
  fictional?: boolean
}
export function latest(s: Series | undefined, maxAge = 12, now = new Date().getFullYear()): { v: number; year: number } | null {
  if (!s) return null
  const ys = Object.keys(s).map(Number).filter((y) => s[y] !== null && Number.isFinite(s[y]) && y >= now - maxAge).sort((a, b) => b - a)
  return ys.length ? { v: s[ys[0]], year: ys[0] } : null
}
function recent(s: Series | undefined, n: number): number[] {
  if (!s) return []
  return Object.keys(s).map(Number).sort((a, b) => b - a).slice(0, n).map((y) => s[y]).filter((x) => Number.isFinite(x))
}
const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
function slope(s: Series | undefined, n = 10): number {
  if (!s) return 0
  const pts = Object.keys(s).map(Number).sort((a, b) => b - a).slice(0, n).map((y) => [y, s[y]] as const).filter(([, v]) => Number.isFinite(v))
  if (pts.length < 3) return 0
  const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length
  const my = pts.reduce((a, p) => a + p[1], 0) / pts.length
  const num = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0)
  const den = pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0)
  return den ? num / den : 0
}
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const hav = (a: CountryMeta, b: CountryMeta) => {
  if (a.lat === null || a.lon === null || b.lat === null || b.lon === null) return 8000
  const r = Math.PI / 180
  const d = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2
  return Math.max(500, 12742 * Math.asin(Math.sqrt(d)))
}

// ---------------------------------------------------------------- model parameters (documented ranges)
export interface Param {
  id: string
  label: string
  range: [number, number, number]
  basis: string
}
export const PARAMS: Record<string, Param> = {
  okun: { id: 'okun', label: 'Okun coefficient (unemployment change per 1 pp growth)', range: [0.25, 0.4, 0.5], basis: 'Okun’s law estimates for advanced and emerging economies (IMF WEO 2012; Ball, Leigh & Loungani 2017).' },
  phillips: { id: 'phillips', label: 'Inflation response to excess growth', range: [0.1, 0.25, 0.4], basis: 'Flattened Phillips-curve slopes in recent IMF and BIS estimates.' },
  oilTot: { id: 'oilTot', label: 'Real-GDP pass-through of commodity terms-of-trade changes', range: [0.1, 0.2, 0.35], basis: 'Price changes mostly move exporters’ income, not output volume; real-GDP effects via fiscal and investment channels (IMF Regional Economic Outlooks, 2015–16 oil shock).' },
  oilCpi: { id: 'oilCpi', label: 'Consumer-price pass-through of a 1% oil price change (pp)', range: [0.015, 0.03, 0.05], basis: 'IMF/ECB rules of thumb: +10% oil ≈ +0.15–0.5 pp headline inflation in year one.' },
  oilDemand: { id: 'oilDemand', label: 'Growth effect on oil importers of a 1% oil price change (pp)', range: [0.005, 0.012, 0.02], basis: 'IMF WEO: +10% oil ≈ −0.1 to −0.2 pp global growth.' },
  ftaTrade: { id: 'ftaTrade', label: 'Increase in bilateral trade from an FTA (fully phased in)', range: [0.2, 0.35, 0.6], basis: 'Gravity-model meta-estimates (Baier & Bergstrand 2007; Head & Mayer 2014).' },
  tradeGdp: { id: 'tradeGdp', label: 'Real GDP change per 1% of GDP of extra trade', range: [0.05, 0.15, 0.3], basis: 'Static gains-from-trade estimates (Arkolakis, Costinot & Rodríguez-Clare 2012).' },
  sanctionTrade: { id: 'sanctionTrade', label: 'Bilateral trade lost under full sanctions', range: [0.5, 0.75, 0.95], basis: 'Empirical sanctions studies (Felbermayr et al., Global Sanctions Data Base).' },
  partnerElasticity: { id: 'partnerElasticity', label: 'Export response to a partner’s demand (import elasticity)', range: [1.2, 1.8, 2.5], basis: 'Income elasticities of import demand (IMF, OECD trade models).' },
  chokeGdp: { id: 'chokeGdp', label: 'GDP loss per year of closure for a fully exposed open economy (%)', range: [0.1, 0.35, 0.8], basis: 'Red Sea 2024 and Suez 2021 disruption studies (IMF PortWatch, Kiel Institute).' },
  chokeCpi: { id: 'chokeCpi', label: 'Inflation from higher shipping costs for exposed economies (pp)', range: [0.1, 0.3, 0.7], basis: 'IMF: doubling freight rates adds ~0.7 pp to inflation after a year (Carrière-Swallow et al. 2022).' },
  rateGdp: { id: 'rateGdp', label: 'Growth effect of +1 pp policy rate (pp, peak year 2)', range: [0.15, 0.3, 0.5], basis: 'Central-bank model averages (Fed FRB/US, BoC ToTEM, ECB).' },
  rateCpi: { id: 'rateCpi', label: 'Inflation effect of +1 pp policy rate (pp, years 2–3)', range: [0.1, 0.2, 0.35], basis: 'Same central-bank model averages.' },
  fxPass: { id: 'fxPass', label: 'Exchange-rate pass-through to consumer prices', range: [0.1, 0.2, 0.4], basis: 'IMF estimates: lower in advanced, higher in emerging economies.' },
  fxExports: { id: 'fxExports', label: 'Export volume response to a 1% depreciation', range: [0.2, 0.4, 0.7], basis: 'Trade elasticity estimates (IMF WEO 2015).' },
  multiplier: { id: 'multiplier', label: 'Fiscal multiplier (year one)', range: [0.4, 0.8, 1.2], basis: 'IMF and OECD fiscal multiplier surveys.' },
  stabilityGrowth: { id: 'stabilityGrowth', label: 'Growth effect of +1 WGI political-stability unit (pp)', range: [0.2, 0.6, 1.2], basis: 'Cross-country governance–growth regressions; wide uncertainty.' },
  finSpill: { id: 'finSpill', label: 'Growth effect abroad of +1 pp in US-sized policy rates (pp over 2 years)', range: [0.1, 0.35, 0.8], basis: 'Capital-flow and exchange-rate channel; Federal Reserve spillover estimates (e.g. Iacoviello & Navarro 2019), larger for emerging economies.' },
  labourShare: { id: 'labourShare', label: 'Labour share in growth accounting', range: [0.55, 0.6, 0.65], basis: 'Standard Cobb–Douglas calibration.' }
}
export const SHOCK_PARAMS: Record<ShockType, string[]> = { growth: ['okun', 'phillips', 'partnerElasticity'], commodity: ['oilTot', 'oilCpi', 'oilDemand', 'partnerElasticity'], fta: ['ftaTrade', 'tradeGdp', 'partnerElasticity'], sanctions: ['sanctionTrade', 'tradeGdp', 'partnerElasticity'], birthRate: ['labourShare'], chokepoint: ['chokeGdp', 'chokeCpi', 'oilCpi', 'oilDemand'], rate: ['rateGdp', 'rateCpi', 'okun', 'finSpill'], currency: ['fxPass', 'fxExports'], fiscal: ['multiplier', 'okun', 'phillips'], migration: ['labourShare'], stability: ['stabilityGrowth'], module: ['okun', 'phillips', 'partnerElasticity'] }
export const SHOCK_CONFIDENCE: Record<ShockType, 'medium' | 'low'> = { growth: 'medium', commodity: 'medium', fta: 'low', sanctions: 'low', birthRate: 'medium', chokepoint: 'low', rate: 'medium', currency: 'medium', fiscal: 'medium', migration: 'medium', stability: 'low', module: 'low' }

/** Deterministic PRNG (mulberry32), so a scenario re-runs identically. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const tri = (r: () => number, [lo, mode, hi]: [number, number, number]) => {
  const u = r()
  const c = (mode - lo) / (hi - lo || 1)
  return u < c ? lo + Math.sqrt(u * (hi - lo) * (mode - lo)) : hi - Math.sqrt((1 - u) * (hi - lo) * (hi - mode))
}

/** Adds one module effect to a country's yearly shock arrays. v = the sampled parameter; it.scale = exposure. */
function applyItem(it: ChannelItem, v: number, H: number, ch: Record<'growth' | 'inflation' | 'debt' | 'unemployment' | 'exports', number[]>, migrate: (v: number) => void): void {
  const x = v * it.scale
  if (it.channel === 'migration') return migrate(x)
  const a = ch[it.channel]
  const lag = Math.max(1, it.lag ?? 1)
  if (it.profile === 'level') for (let k = 0; k < lag; k++) it.start + k < H && (a[it.start + k] += x / lag) // a step, spread over lag years
  else if (it.profile === 'hit') {
    // A loss in the first year, part of which is won back over the next years.
    if (it.start < H) a[it.start] += x
    const back = it.recover ?? 0.6
    for (let k = 1; k <= lag; k++) if (it.start + k < H) a[it.start + k] -= (x * back) / lag
  } else for (let t = it.start; t < Math.min(H, it.start + it.years); t++) a[t] += x * Math.min(1, (t - it.start + 1) / lag) // sustained, ramping up
}

// ---------------------------------------------------------------- the engine
export const METRICS = ['gdp', 'gdpGrowth', 'inflation', 'unemployment', 'debt', 'population', 'labour', 'age65', 'exports'] as const
export type Metric = (typeof METRICS)[number]
export const METRIC_LABEL: Record<Metric, string> = { gdp: 'Real GDP (US$, constant at base year)', gdpGrowth: 'GDP growth (%)', inflation: 'Inflation (%)', unemployment: 'Unemployment (%)', debt: 'Government debt (% of GDP)', population: 'Population', labour: 'Labour force', age65: 'Population 65+ (%)', exports: 'Exports (% of GDP)' }

export interface CountryBase {
  meta: CountryMeta
  baseYear: number
  gdp: number
  g0: number
  gLR: number
  pi0: number
  piLR: number
  u0: number
  uLR: number
  debt: number
  r: number
  pop: number
  young: number
  old: number
  oldGrowth: number
  birth: number
  birthSlope: number
  death: number
  deathSlope: number
  mig: number
  labourRatio: number
  exportsPct: number
  importsPct: number
  imfGrowth: Series | null
  fuelNet: number
  metalNet: number
  foodNet: number
  /** Which inputs were real data vs fallback assumptions. */
  fallbacks: string[]
}

const imfAt = (ds: Dataset, iso3: string, k: 'debt', now: number) => {
  const s = ds.imf?.[iso3]?.[k]
  return s?.[now - 1] ?? s?.[now] ?? null
}

export function countryBase(ds: Dataset, iso3: string, now = new Date().getFullYear()): CountryBase | null {
  const v = ds.values[iso3]
  const meta = ds.countries.find((c) => c.iso3 === iso3)
  if (!v || !meta) return null
  const gdp = latest(v.gdp)
  const pop = latest(v.population)
  if (!gdp || !pop) return null
  const fb: string[] = []
  const got = (k: string, fallback: number, label: string) => {
    const l = latest(v[k])
    if (!l) fb.push(label)
    return l?.v ?? fallback
  }
  const growths = recent(v.gdpGrowth, 6).filter((g) => Math.abs(g) < 25)
  const g0 = median(growths.slice(0, 3)) ?? (fb.push('recent GDP growth'), 2.5)
  const gTrend = median(growths) ?? g0
  const infl = recent(v.inflation, 10).filter((x) => Math.abs(x) < 200)
  const pi0 = infl[0] ?? (fb.push('inflation'), 3)
  const piLR = clamp(median(infl) ?? 3, 0, 25)
  const unem = recent(v.unemployment, 10)
  const age0014 = got('age0014', 25, 'population aged 0–14') / 100
  const age65 = got('age65', 9, 'population aged 65+') / 100
  const birth = got('birthRate', 18, 'birth rate')
  const death = got('deathRate', 8, 'death rate')
  const labour = latest(v.labour)?.v ?? (fb.push('labour force'), pop.v * 0.45)
  const working = pop.v * (1 - age0014 - age65)
  const merchShare = 0.8 // goods are ~80% of exports+imports of goods & services worldwide (WTO) — assumption
  const exp = got('exports', 30, 'exports') / 100
  const imp = got('imports', 30, 'imports') / 100
  const net = (e: string, i: string) => (got(e, 0, e) / 100) * exp * merchShare - (got(i, 0, i) / 100) * imp * merchShare
  const old65 = v.age65 && v.population ? Object.fromEntries(Object.keys(v.age65).map(Number).filter((y) => v.population[y]).map((y) => [y, (v.age65[y] / 100) * v.population[y]])) : {}
  const oldYs = Object.keys(old65).map(Number).sort((a, b) => a - b).slice(-10)
  const oldGrowth = oldYs.length >= 3 ? clamp((old65[oldYs[oldYs.length - 1]] / old65[oldYs[0]]) ** (1 / (oldYs[oldYs.length - 1] - oldYs[0])) - 1, -0.01, 0.04) : 0.025
  return {
    meta,
    baseYear: Math.min(gdp.year, pop.year, now - 1),
    gdp: gdp.v,
    g0: clamp(g0, -10, 12),
    gLR: clamp(0.5 * gTrend + 0.5 * 2.5, -1, 6),
    pi0: clamp(pi0, -5, 100),
    piLR,
    u0: unem[0] ?? (fb.push('unemployment'), 6),
    uLR: median(unem) ?? 6,
    debt: imfAt(ds, iso3, 'debt', now) ?? got('debt', 60, 'government debt'),
    imfGrowth: ds.imf?.[iso3]?.growth ?? null,
    r: clamp(latest(v.lendingRate)?.v ?? piLR + 2, 0, 40) / 100,
    pop: pop.v,
    young: pop.v * age0014,
    old: pop.v * age65,
    oldGrowth,
    birth,
    birthSlope: clamp(slope(v.birthRate), -0.6, 0.3),
    death,
    deathSlope: clamp(slope(v.deathRate), -0.3, 0.3),
    mig: latest(v.migration)?.v ?? 0,
    labourRatio: working > 0 ? clamp(labour / working, 0.3, 1) : 0.7,
    exportsPct: exp * 100,
    importsPct: imp * 100,
    fuelNet: net('fuelExp', 'fuelImp') * 100,
    metalNet: net('metalExp', 'metalImp') * 100,
    foodNet: net('foodExp', 'foodImp') * 100,
    fallbacks: fb
  }
}

export interface Band {
  p10: number
  p50: number
  p90: number
}
export interface SimResult {
  spec: ScenarioSpec
  baseYear: number
  years: number[]
  countries: string[]
  /** [iso3][metric] = baseline path, and scenario percentile bands, per year. */
  baseline: Record<string, Record<Metric, number[]>>
  scenario: Record<string, Record<Metric, Band[]>>
  regions: Record<string, { baseline: number[]; scenario: Band[]; popBaseline: number[]; popScenario: Band[] }>
  world: { gdpBaseline: number[]; gdp: Band[]; popBaseline: number[]; pop: Band[] }
  assumptions: { label: string; detail: string; kind: 'data' | 'assumption' | 'parameter' }[]
  confidence: 'low' | 'medium' | 'high'
  effects: { iso3: string; name: string; gdpPct: Band; growthPp: Band }[]
  ms: number
  modelVersion?: string
  seed?: number
  /** One-at-a-time sensitivity of the outcome GDP (% vs baseline at the end) to each uncertain parameter. */
  sensitivity?: { of: string; items: { id: string; label: string; low: number; high: number }[] }
  /** How the effect spread, at central parameters: cumulative growth effect (pp) by stage, and who passed it on. */
  spread?: { direct: Record<string, number>; first: Record<string, number>; second: Record<string, number>; links: { from: string; to: string; pp: number }[]; observedTrade: boolean }
  /** What a module worked out before simulating (exposures, revenue, people affected). */
  modules?: { title: string; notes: { label: string; value: string; kind: 'data' | 'assumption' | 'calculation' }[] }[]
}

/** Bilateral trade shares from a gravity model: partner GDP over distance, normalised per exporter. */
export function gravityShares(bases: CountryBase[], observed?: Dataset['trade']): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>()
  for (const a of bases) {
    let sum = 0
    const row = new Map<string, number>()
    // Observed exports by partner when the country reports them; otherwise the gravity estimate.
    const seen = observed?.[a.meta.iso3]
    const useSeen = !!seen && bases.filter((b) => b !== a && (seen[b.meta.iso3] ?? 0) > 0).length >= Math.min(5, bases.length - 1)
    for (const b of bases) {
      if (a === b) continue
      const w = useSeen ? (seen![b.meta.iso3] ?? 0) : b.gdp / hav(a.meta, b.meta)
      row.set(b.meta.iso3, w)
      sum += w
    }
    for (const [k, w] of row) row.set(k, w / (sum || 1))
    out.set(a.meta.iso3, row)
  }
  return out
}

export function simulate(ds: Dataset, spec: ScenarioSpec, seed = 42): SimResult {
  const t0 = Date.now()
  const H = clamp(Math.round(spec.horizon), 1, 30)
  const runs = clamp(Math.round(spec.runs), 20, 400)
  const bases = ds.countries.map((c) => countryBase(ds, c.iso3)).filter((b): b is CountryBase => !!b)
  const idx = new Map(bases.map((b, i) => [b.meta.iso3, i]))
  const N = bases.length
  const baseYear = Math.max(...bases.map((b) => b.baseYear))
  const shares = gravityShares(bases, ds.trade)
  const usGdp = ds.fictional ? Math.max(...bases.map((b) => b.gdp)) : (bases[idx.get('USA') ?? -1]?.gdp ?? Math.max(...bases.map((b) => b.gdp)))
  const shareArr = bases.map((a) => bases.map((b) => shares.get(a.meta.iso3)!.get(b.meta.iso3) ?? 0))
  const all = (cs: string[] | 'world') => (cs === 'world' ? bases.map((_, i) => i) : cs.map((c) => idx.get(c)).filter((i): i is number => i !== undefined))

  // Modules (policy, technology, disaster, resource, supply) become documented per-country effects.
  const compiled = spec.shocks.map((s) => (s.type === 'module' ? compileModule(ds, bases, s) : null))
  const allParams: Record<string, Param> = { ...PARAMS }
  for (const c of compiled) for (const p of c?.params ?? []) allParams[p.id] = p
  for (const s of spec.shocks)
    if (s.type === 'chokepoint') {
      const cp = CHOKEPOINTS.find((c) => c.id === s.route)!
      allParams[`oil:${cp.id}`] = { id: `oil:${cp.id}`, label: `Oil-price jump while ${cp.name} is closed (%)`, range: cp.oilShock, basis: cp.note }
    }
  if (spec.baseline) allParams.baseGrowth = { id: 'baseGrowth', label: 'Error in the baseline growth path (pp a year)', range: [-1.2, 0, 1.2], basis: 'Assumption: long-range growth projections are often wrong by about this much.' }
  const central = () => Object.fromEntries(Object.values(allParams).map((p) => [p.id, p.range[1]]))
  const draw = (r: () => number) => Object.fromEntries(Object.values(allParams).map((p) => [p.id, tri(r, p.range)]))

  /** One path. shocked=false gives the baseline (parameters irrelevant then). */
  const path = (shocked: boolean, P: Record<string, number>, stages?: { d0: number[]; d1: number[]; d2: number[]; links: { i: number; j: number; pp: number }[] }) => {
    const out: Record<Metric, number[]>[] = bases.map(() => ({ gdp: [], gdpGrowth: [], inflation: [], unemployment: [], debt: [], population: [], labour: [], age65: [], exports: [] }))
    const st = bases.map((b) => ({ gdp: b.gdp, debt: b.debt, pop: b.pop, young: b.young, old: b.old, birth: b.birth, death: b.death, exportsPct: b.exportsPct, fx: 0 }))
    // Per-year direct shocks (growth pp, inflation pp, extra migrants, birth multiplier).
    const dG = Array.from({ length: N }, () => new Array(H).fill(0))
    const dPi = Array.from({ length: N }, () => new Array(H).fill(0))
    const dMig = new Array(N).fill(0)
    const birthMul = new Array(N).fill(1)
    const dU = Array.from({ length: N }, () => new Array(H).fill(0))
    const dExp = Array.from({ length: N }, () => new Array(H).fill(0))
    const dDebt = Array.from({ length: N }, () => new Array(H).fill(0))
    if (shocked)
      for (let si = 0; si < spec.shocks.length; si++) {
        const s = spec.shocks[si]
        if (s.type === 'module') {
          for (const it of compiled[si]!.items) {
            const i = idx.get(it.iso3)
            if (i !== undefined) applyItem(it, P[it.param] ?? 0, H, { growth: dG[i], inflation: dPi[i], debt: dDebt[i], unemployment: dU[i], exports: dExp[i] }, (v) => (dMig[i] += v))
          }
        } else if (s.type === 'growth') for (const i of all(s.countries)) for (let t = 0; t < Math.min(H, s.years); t++) dG[i][t] += s.delta
        else if (s.type === 'commodity' || s.type === 'chokepoint') {
          const comm = s.type === 'commodity' ? COMMODITIES.find((c) => c.id === s.commodity)! : COMMODITIES[0]
          const route = s.type === 'chokepoint' ? CHOKEPOINTS.find((c) => c.id === s.route) : null
          const change = s.type === 'commodity' ? s.change : P[`oil:${route!.id}`]
          const years = s.years
          for (let i = 0; i < N; i++) {
            const b = bases[i]
            const net = comm.id === 'oil' || comm.id === 'gas' ? b.fuelNet : comm.id === 'food' ? b.foodNet : b.metalNet
            for (let t = 0; t < Math.min(H, years + 1); t++) {
              const on = t < years ? 1 : 0
              // Terms-of-trade income: exporters gain, importers lose (level shift in the first year of the change).
              if (t === 0 || (t === years && years < H)) dG[i][t] += (t === 0 ? 1 : -1) * (net / 100) * change * P.oilTot * comm.weight
              if (comm.id === 'oil' || comm.id === 'gas') {
                // The drag lifts again when the price returns to normal, as the income effect above does.
                if (t === 0 || (t === years && years < H)) dG[i][t] -= (t === 0 ? 1 : -1) * change * P.oilDemand * comm.weight * (net < 0 ? 1 : 0.3)
                dPi[i][t] += on * (t === 0 ? 1 : t === 1 ? 0.3 : 0) * change * P.oilCpi * comm.weight
              } else if (comm.id === 'food') dPi[i][t] += on * (t === 0 ? 1 : 0) * change * 0.015 * Math.max(0, -net / 5 + 0.3)
            }
            if (route) {
              const ex = route.exposure[b.meta.region] ?? 0.1
              const open = clamp((b.exportsPct + b.importsPct) / 100, 0.1, 2)
              const hit = ex * open * P.chokeGdp * (route.tradeShare / 12)
              for (let t = 0; t < Math.min(H, years); t++) {
                dG[i][t] -= hit
                dPi[i][t] += ex * P.chokeCpi * (route.tradeShare / 12 + 0.3)
              }
              // After reopening, about half of the lost output is made up (delayed shipments, restocking).
              if (years < H) dG[i][years] += hit * Math.min(years, 2) * 0.5
            }
          }
        } else if (s.type === 'fta' || s.type === 'sanctions') {
          const A = all(s.a)
          const B = all(s.b)
          for (const [X, Y] of [
            [A, B],
            [B, A]
          ]) {
            for (const i of X) {
              const bilat = Y.reduce((a, j) => a + shareArr[i][j], 0) * bases[i].exportsPct // % of GDP exported to the other side
              for (let t = 0; t < H; t++) {
                const phase = s.type === 'fta' ? Math.min(1, (t + 1) / 5) : 1
                const prev = s.type === 'fta' ? Math.min(1, t / 5) : t === 0 ? 0 : 1
                const tradeChange = s.type === 'fta' ? bilat * P.ftaTrade : -bilat * P.sanctionTrade * s.severity
                dExp[i][t] += tradeChange * phase
                dG[i][t] += tradeChange * (phase - prev) * P.tradeGdp * (s.type === 'sanctions' ? 2 : 1)
                if (s.type === 'sanctions' && t === 0) dPi[i][t] += Math.min(3, Math.abs(tradeChange) * 0.1)
              }
            }
          }
        } else if (s.type === 'birthRate') for (const i of all(s.countries)) birthMul[i] *= 1 + s.change / 100
        else if (s.type === 'rate')
          for (const i of all(s.countries))
            for (let t = 0; t < H; t++) {
              const on = t < s.years ? 1 : 0.3
              dG[i][t] -= s.delta * P.rateGdp * (t === 0 ? 0.5 : t === 1 ? 1 : t < s.years + 1 ? 0.4 : 0) * on
              dPi[i][t] -= s.delta * P.rateCpi * (t === 0 ? 0.2 : t <= 2 ? 1 : t < s.years + 2 ? 0.4 : 0) * on
              // Capital flows: a large economy's rates move financial conditions abroad, in proportion to its size.
              const weight = Math.min(1, bases[i].gdp / usGdp)
              if (weight > 0.03 && t < 6) for (let j = 0; j < N; j++) if (j !== i) dG[j][t] -= s.delta * P.finSpill * (t < 2 ? 0.5 : -0.15) * weight * (bases[j].meta.income === 'High income' ? 0.7 : 1.1)
            }
        else if (s.type === 'currency')
          for (const i of all(s.countries)) {
            dPi[i][0] += s.change * P.fxPass * 0.6
            if (H > 1) dPi[i][1] += s.change * P.fxPass * 0.4
            dG[i][0] += ((s.change * P.fxExports) / 100) * bases[i].exportsPct * 0.5
            if (H > 1) dG[i][1] += ((s.change * P.fxExports) / 100) * bases[i].exportsPct * 0.5
            for (let t = 0; t < H; t++) dExp[i][t] += (s.change * P.fxExports * bases[i].exportsPct) / 100
          }
        else if (s.type === 'fiscal')
          for (const i of all(s.countries))
            for (let t = 0; t < H; t++) {
              if (t < s.years) dDebt[i][t] += s.delta
              dG[i][t] += t === 0 ? s.delta * P.multiplier : t === s.years ? -s.delta * P.multiplier : 0
              dPi[i][t] += t < s.years ? s.delta * P.multiplier * P.phillips * 0.5 : 0
            }
        else if (s.type === 'migration') for (const i of all(s.countries)) dMig[i] += s.delta
        else if (s.type === 'stability') for (const i of all(s.countries)) for (let t = 0; t < H; t++) dG[i][t] += s.delta * P.stabilityGrowth * (t === 0 ? 0.5 : 1)
      }
    // Trade spillovers (two rounds): a partner’s growth change moves your exports and so your growth.
    const total = () => dG.map((g) => g.reduce((a, b) => a + b, 0))
    if (stages) stages.d0 = total()
    if (shocked && spec.shocks.length) {
      for (let round = 0; round < 2; round++) {
        // Demand spills over when it changes; once a change has lasted a few years, supply adjusts and most of it fades.
        const news = dG.map((g) => g.map((v, t) => (t === 0 ? v : v - (0.7 * (g[t - 1] + (g[t - 2] ?? 0) + (g[t - 3] ?? 0))) / 3)))
        const add = Array.from({ length: N }, () => new Array(H).fill(0))
        for (let t = 0; t < H; t++)
          for (let j = 0; j < N; j++) {
            let s = 0
            for (let i = 0; i < N; i++) if (news[i][t] !== 0 && i !== j) s += shareArr[j][i] * news[i][t]
            add[j][t] = (Math.min(bases[j].exportsPct, 80) / 100) * P.partnerElasticity * s * (round === 0 ? 1 : 0.5) * 0.5
          }
        if (stages) {
          const src = news.map((g) => g.reduce((a, b) => a + b, 0))
          for (let j = 0; j < N; j++)
            for (let i = 0; i < N; i++) {
              if (i === j || !src[i]) continue
              const pp = (Math.min(bases[j].exportsPct, 80) / 100) * P.partnerElasticity * shareArr[j][i] * src[i] * (round === 0 ? 1 : 0.5) * 0.5
              if (Math.abs(pp) > 1e-4) stages.links.push({ i, j, pp })
            }
        }
        for (let j = 0; j < N; j++) for (let t = 0; t < H; t++) dG[j][t] += add[j][t]
        if (stages) stages[round === 0 ? 'd1' : 'd2'] = total()
      }
    }
    for (let i = 0; i < N; i++) {
      const b = bases[i]
      const s = st[i]
      for (let t = 0; t < H; t++) {
        // Demography: births, deaths, migration; children age into working age over 15 years.
        const birth = Math.max(4, (b.birth + b.birthSlope * (t + 1) * Math.exp(-t / 25)) * birthMul[i])
        const death = Math.max(1, b.death + b.deathSlope * (t + 1) * Math.exp(-t / 25))
        const births = (birth / 1000) * s.pop
        const deaths = (death / 1000) * s.pop
        const mig = b.mig + dMig[i]
        const youngOut = s.young / 15
        s.young = Math.max(0, s.young + births - youngOut - deaths * 0.05)
        s.old = s.old * (1 + b.oldGrowth * Math.exp(-t / 25))
        s.pop = Math.max(1, s.pop + births - deaths + mig)
        const working = Math.max(0.2 * s.pop, s.pop - s.young - s.old)
        const labour = working * b.labourRatio
        // Output: trend converging to the long run, plus shocks, plus the labour-force effect (growth accounting).
        const trend = b.imfGrowth?.[baseYear + t + 1] ?? b.gLR + (b.g0 - b.gLR) * 0.85 ** t
        const g = trend + dG[i][t] + (shocked && P.baseGrowth ? P.baseGrowth : 0)
        s.gdp *= 1 + (Number.isFinite(g) ? clamp(g, -30, 30) : 0) / 100
        const pi = b.piLR + (b.pi0 - b.piLR) * 0.6 ** t + dPi[i][t] + (shocked ? P.phillips * (dG[i][t] > 0 ? dG[i][t] : dG[i][t] * 0.5) : 0)
        const u = clamp(b.uLR + (b.u0 - b.uLR) * 0.7 ** t - (shocked ? P.okun * dG[i][t] : 0) + dU[i][t], 0.5, 60)
        // Debt: d' = d(1+r)/(1+g+π) + primary deficit (baseline: primary balance zero).
        s.debt = clamp((s.debt * (1 + b.r)) / ((1 + g / 100) * (1 + pi / 100)) + dDebt[i][t], 0, 400)
        s.exportsPct = clamp(b.exportsPct + dExp[i][t], 0, 400)
        const o = out[i]
        o.gdp.push(s.gdp)
        o.gdpGrowth.push(g)
        o.inflation.push(pi)
        o.unemployment.push(u)
        o.debt.push(s.debt)
        o.population.push(s.pop)
        o.labour.push(labour)
        o.age65.push((s.old / s.pop) * 100)
        o.exports.push(s.exportsPct)
      }
    }
    return out
  }

  // Labour-force feedback into growth is applied after demography (birth-rate and migration scenarios).
  const base = path(false, central())
  const r = rng(seed)
  const demographic = spec.shocks.some((s) => s.type === 'birthRate' || s.type === 'migration') || compiled.some((c) => c?.items.some((i) => i.channel === 'migration'))
  // Growth accounting: g_scenario += labour share × (labour-force growth difference), compounding into GDP.
  const withLabour = (run: Record<Metric, number[]>[]) => {
    if (demographic)
      for (let i = 0; i < N; i++) {
        let level = 1
        for (let t = 0; t < H; t++) {
          const lb = base[i].labour
          const ls = run[i].labour
          const gb = t === 0 ? 0 : (lb[t] / lb[t - 1] - 1) * 100
          const gs = t === 0 ? 0 : (ls[t] / ls[t - 1] - 1) * 100
          const extra = Number.isFinite(gs - gb) ? clamp(PARAMS.labourShare.range[1] * (gs - gb), -3, 3) : 0
          run[i].gdpGrowth[t] += extra
          level *= 1 + extra / 100
          run[i].gdp[t] *= level
        }
      }
    return run
  }
  const sims: Record<Metric, number[]>[][] = []
  for (let k = 0; k < runs; k++) sims.push(withLabour(path(true, draw(r))))
  const pct = (xs: number[]): Band => {
    const s = [...xs].sort((a, b) => a - b)
    const q = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]
    return { p10: q(0.1), p50: q(0.5), p90: q(0.9) }
  }
  const focus = spec.focus.filter((c) => idx.has(c))
  const changed = new Set<string>()
  for (const s of spec.shocks) {
    const add = (cs: string[] | 'world') => (cs === 'world' ? [] : cs).forEach((c) => changed.add(c))
    if ('countries' in s) add(s.countries)
    if ('a' in s) (add(s.a), add(s.b))
  }
  for (const c of compiled) c?.focus.forEach((x) => changed.add(x))
  const report = [...new Set([...focus, ...changed])].filter((c) => idx.has(c)).slice(0, 30)
  const baseline: SimResult['baseline'] = {}
  const scenario: SimResult['scenario'] = {}
  for (const c of report) {
    const i = idx.get(c)!
    baseline[c] = base[i]
    scenario[c] = Object.fromEntries(METRICS.map((m) => [m, Array.from({ length: H }, (_, t) => pct(sims.map((s) => s[i][m][t])))])) as Record<Metric, Band[]>
  }
  const regionsOf = [...new Set(bases.map((b) => b.meta.region))]
  const regions: SimResult['regions'] = {}
  for (const rg of regionsOf) {
    const ids = bases.map((b, i) => (b.meta.region === rg ? i : -1)).filter((i) => i >= 0)
    const sum = (run: Record<Metric, number[]>[], m: Metric, t: number) => ids.reduce((a, i) => a + run[i][m][t], 0)
    regions[rg] = { baseline: Array.from({ length: H }, (_, t) => sum(base, 'gdp', t)), scenario: Array.from({ length: H }, (_, t) => pct(sims.map((s) => sum(s, 'gdp', t)))), popBaseline: Array.from({ length: H }, (_, t) => sum(base, 'population', t)), popScenario: Array.from({ length: H }, (_, t) => pct(sims.map((s) => sum(s, 'population', t)))) }
  }
  const wsum = (run: Record<Metric, number[]>[], m: Metric, t: number) => run.reduce((a, c) => a + c[m][t], 0)
  const world = { gdpBaseline: Array.from({ length: H }, (_, t) => wsum(base, 'gdp', t)), gdp: Array.from({ length: H }, (_, t) => pct(sims.map((s) => wsum(s, 'gdp', t)))), popBaseline: Array.from({ length: H }, (_, t) => wsum(base, 'population', t)), pop: Array.from({ length: H }, (_, t) => pct(sims.map((s) => wsum(s, 'population', t)))) }
  // Largest GDP effects at the horizon (per cent of baseline), every country.
  const effects = bases
    .map((b, i) => ({ iso3: b.meta.iso3, name: b.meta.name, gdpPct: pct(sims.map((s) => (s[i].gdp[H - 1] / base[i].gdp[H - 1] - 1) * 100)), growthPp: pct(sims.map((s) => s[i].gdpGrowth.reduce((a, x) => a + x, 0) / H - base[i].gdpGrowth.reduce((a, x) => a + x, 0) / H)) }))
    // Micro-economies (< 1 million people) are simulated but not ranked: their statistics swing too much.
    .filter((e) => Math.abs(e.gdpPct.p50) > 0.005 && ((bases[idx.get(e.iso3)!]?.pop ?? 0) >= 1e6 || !!ds.fictional || changed.has(e.iso3)))
    .sort((a, b) => Math.abs(b.gdpPct.p50) - Math.abs(a.gdpPct.p50))
    .slice(0, 40)
  const used = new Set([...(spec.baseline ? ['baseGrowth'] : []), ...spec.shocks.flatMap((s) => [...SHOCK_PARAMS[s.type], ...(s.type === 'chokepoint' ? [`oil:${s.route}`] : [])]), ...compiled.flatMap((c) => (c?.params ?? []).map((p) => p.id))])
  // Stages of the spread, at central parameters.
  const stages = { d0: [] as number[], d1: [] as number[], d2: [] as number[], links: [] as { i: number; j: number; pp: number }[] }
  let sensitivity: SimResult['sensitivity']
  let spread: SimResult['spread']
  if (spec.shocks.length) {
    path(true, central(), stages)
    const top = (xs: number[]) => Object.fromEntries(xs.map((v, i) => [bases[i].meta.iso3, v] as const).filter(([c, v]) => Math.abs(v) > 0.002 && (bases[idx.get(c)!].pop >= 1e6 || ds.fictional || changed.has(c))).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 40))
    const keep = new Set([...Object.keys(top(stages.d0)), ...Object.keys(top(stages.d2))])
    const merged = new Map<string, number>()
    for (const l of stages.links) merged.set(`${bases[l.i].meta.iso3}>${bases[l.j].meta.iso3}`, (merged.get(`${bases[l.i].meta.iso3}>${bases[l.j].meta.iso3}`) ?? 0) + l.pp)
    spread = {
      direct: top(stages.d0),
      first: top(stages.d1.map((v, i) => v - stages.d0[i])),
      second: top(stages.d2.map((v, i) => v - stages.d1[i])),
      links: [...merged].map(([k, pp]) => ({ from: k.slice(0, 3), to: k.slice(4), pp })).filter((l) => keep.has(l.from) && keep.has(l.to)).sort((a, b) => Math.abs(b.pp) - Math.abs(a.pp)).slice(0, 80),
      observedTrade: !!ds.trade && Object.keys(ds.trade).length > 0
    }
    const target = report.find((c) => Math.abs(stages.d2[idx.get(c)!]) > 0.001) ?? null
    const outcome = (run: Record<Metric, number[]>[]) => (target ? (run[idx.get(target)!].gdp[H - 1] / base[idx.get(target)!].gdp[H - 1] - 1) * 100 : (run.reduce((a, c) => a + c.gdp[H - 1], 0) / base.reduce((a, c) => a + c.gdp[H - 1], 0) - 1) * 100)
    const items = [...used].map((k) => {
      const at = (v: number) => outcome(withLabour(path(true, { ...central(), [k]: v })))
      return { id: k, label: allParams[k].label, low: at(allParams[k].range[0]), high: at(allParams[k].range[2]) }
    })
    sensitivity = { of: target ? bases[idx.get(target)!].meta.name : 'World', items: items.filter((i) => Math.abs(i.high - i.low) > Math.max(5e-3, 0.02 * Math.max(...items.map((x) => Math.abs(x.high - x.low))))).sort((a, b) => Math.abs(b.high - b.low) - Math.abs(a.high - a.low)).slice(0, 10) }
  }
  const fallbacks = report.flatMap((c) => (bases[idx.get(c)!].fallbacks.length ? [`${bases[idx.get(c)!].meta.name}: no recent data for ${bases[idx.get(c)!].fallbacks.join(', ')} — a neutral assumption was used`] : []))
  const assumptions: SimResult['assumptions'] = [
    ds.fictional ? { kind: 'assumption', label: 'Starting point', detail: `A fictional world: every starting value for its ${bases.length} countries was invented by you.` } : { kind: 'data', label: 'Starting point', detail: `Latest World Bank values for ${bases.length} economies (base year ${baseYear}); GDP is held in constant US$ of each country’s latest year.` },
    { kind: 'assumption', label: 'Baseline', detail: (ds.imf && !ds.fictional ? 'Growth follows the IMF World Economic Outlook projections while they last, then the model’s own trend. ' : '') + 'Growth converges from its recent median to a blend of its own 6-year trend and 2.5%; inflation and unemployment revert to their 10-year medians; birth and death rates continue their 10-year trends (damped); the 65+ population grows at its last-decade rate; primary budget balance is zero; commodity prices stay at today’s level.' },
    ds.trade && !ds.fictional ? { kind: 'data', label: 'Trade links', detail: `Observed goods exports by partner for ${Object.keys(ds.trade).length} economies (WITS / UN Comtrade); the rest use a gravity estimate (partner GDP ÷ distance).` } : { kind: 'assumption', label: 'Trade links', detail: 'Bilateral trade shares estimated with a gravity model (partner GDP ÷ distance between capitals), not observed bilateral trade.' },
    ...[...used].map((k) => ({ kind: 'parameter' as const, label: allParams[k].label, detail: `Sampled ${+allParams[k].range[0].toPrecision(3)} to ${+allParams[k].range[2].toPrecision(3)} (most likely ${+allParams[k].range[1].toPrecision(3)}). ${allParams[k].basis}` })),
    ...(spec.shocks.length ? [{ kind: 'assumption' as const, label: 'Spillovers', detail: 'A change in one economy moves its trade partners through demand, in two rounds. When a change persists, about 70% of that demand effect fades within three years as supply adjusts.' }] : []),
    { kind: 'assumption', label: 'Uncertainty', detail: `${runs} Monte Carlo runs over these parameter ranges; bands show the 10th–90th percentile. Model structure uncertainty is not included, so real uncertainty is wider.` },
    ...fallbacks.map((f) => ({ kind: 'assumption' as const, label: 'Missing data', detail: f }))
  ]
  const conf = spec.shocks.some((s) => SHOCK_CONFIDENCE[s.type] === 'low') || H > 15 ? 'low' : spec.shocks.length ? 'medium' : 'high'
  return { spec: { ...spec, horizon: H, runs }, baseYear, years: Array.from({ length: H }, (_, t) => baseYear + t + 1), countries: report, baseline, scenario, regions, world, assumptions, confidence: conf, effects, modelVersion: MODEL_VERSION, seed, sensitivity, spread, modules: compiled.flatMap((c, i) => (c ? [{ title: moduleTitle(spec.shocks[i] as ModuleShock, (x) => ds.countries.find((k) => k.iso3 === x)?.name ?? x), notes: c.notes }] : [])), ms: Date.now() - t0 }
}
