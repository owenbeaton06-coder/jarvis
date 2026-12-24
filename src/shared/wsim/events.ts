// WORLD SIMULATOR 2 — world event timeline. Documented events only, each with a public reference. Dates are the
// commonly used ones; the text is a short neutral summary. sim links an event to something to simulate.
import type { ScenarioSpec } from '../worldsim'
import type { HistoryInput } from './history'

export type EventCategory = 'economy' | 'technology' | 'politics' | 'demography' | 'environment' | 'trade'
export interface WorldEvent { year: number; cat: EventCategory; title: string; text: string; ref: string; countries?: string[]; sim?: { kind: 'history'; input: HistoryInput } | { kind: 'scenario'; spec: ScenarioSpec }; projected?: boolean }
const W = (p: string) => `https://en.wikipedia.org/wiki/${p}`
const hist = (name: string, countries: string[], start: number, end: number, change: HistoryInput['change']): WorldEvent['sim'] => ({ kind: 'history', input: { name, countries, start, end, change } })
const scen = (name: string, horizon: number, focus: string[], shocks: ScenarioSpec['shocks']): WorldEvent['sim'] => ({ kind: 'scenario', spec: { name, horizon, runs: 200, focus, shocks } })

export const EVENTS: WorldEvent[] = [
  { year: 1347, cat: 'demography', title: 'Black Death reaches Europe', text: 'Plague killed a large part of Europe’s population within a few years; labour became scarce.', ref: W('Black_Death') },
  { year: 1440, cat: 'technology', title: 'Movable-type printing press in Europe', text: 'Gutenberg’s press made books far cheaper and spread knowledge faster.', ref: W('Printing_press') },
  { year: 1492, cat: 'trade', title: 'Columbus reaches the Americas', text: 'Began lasting contact between the hemispheres, and a catastrophic population collapse among Indigenous peoples.', ref: W('Columbian_exchange') },
  { year: 1602, cat: 'economy', title: 'Dutch East India Company founded', text: 'An early joint-stock company with tradable shares.', ref: W('Dutch_East_India_Company'), countries: ['NLD'] },
  { year: 1760, cat: 'economy', title: 'Industrial Revolution begins in Britain', text: 'Conventional starting date for mechanised production and sustained growth.', ref: W('Industrial_Revolution'), countries: ['GBR'], sim: hist('Industrial Revolution 40 years later', ['GBR'], 1760, 1913, { kind: 'earlier', years: -40 }) },
  { year: 1776, cat: 'politics', title: 'US Declaration of Independence', text: 'Thirteen colonies declared independence from Britain.', ref: W('United_States_Declaration_of_Independence'), countries: ['USA'] },
  { year: 1789, cat: 'politics', title: 'French Revolution', text: 'Ended the old monarchy and reshaped European politics and law.', ref: W('French_Revolution'), countries: ['FRA'] },
  { year: 1804, cat: 'demography', title: 'World population reaches about 1 billion', text: 'Date is an estimate used by the UN.', ref: W('World_population_milestones') },
  { year: 1815, cat: 'environment', title: 'Eruption of Mount Tambora', text: 'Led to the “Year Without a Summer” in 1816 and harvest failures.', ref: W('1815_eruption_of_Mount_Tambora'), countries: ['IDN'], sim: scen('World harvest failure', 5, ['IND', 'EGY', 'NGA', 'CHN', 'USA'], [{ type: 'module', module: 'disaster', input: { hazard: 'crops', severity: 0.6, countries: 'world', start: 0, years: 1 } }]) },
  { year: 1825, cat: 'technology', title: 'First public steam railway', text: 'The Stockton and Darlington Railway opened in England.', ref: W('Stockton_and_Darlington_Railway'), countries: ['GBR'] },
  { year: 1846, cat: 'trade', title: 'Britain repeals the Corn Laws', text: 'A turning point towards free trade in grain.', ref: W('Corn_Laws'), countries: ['GBR'] },
  { year: 1868, cat: 'politics', title: 'Meiji Restoration', text: 'Japan began rapid state-led modernisation.', ref: W('Meiji_Restoration'), countries: ['JPN'], sim: hist('Japan modernises 20 years earlier', ['JPN'], 1870, 1940, { kind: 'earlier', years: 20 }) },
  { year: 1869, cat: 'trade', title: 'Suez Canal opens', text: 'Cut the sea route between Europe and Asia by thousands of kilometres.', ref: W('Suez_Canal'), countries: ['EGY'], sim: scen('Suez Canal closed for 1 year', 5, ['EGY', 'DEU', 'ITA', 'CHN', 'IND'], [{ type: 'chokepoint', route: 'suez', years: 1 }]) },
  { year: 1879, cat: 'technology', title: 'Practical electric light', text: 'Edison demonstrated a long-lasting incandescent lamp; electric grids followed.', ref: W('Incandescent_light_bulb'), countries: ['USA'] },
  { year: 1913, cat: 'technology', title: 'Moving assembly line at Ford', text: 'Cut the time to build a car dramatically.', ref: W('Assembly_line'), countries: ['USA'] },
  { year: 1914, cat: 'trade', title: 'Panama Canal opens', text: 'Linked the Atlantic and Pacific for shipping.', ref: W('Panama_Canal'), countries: ['PAN'], sim: scen('Panama Canal closed for 1 year', 5, ['PAN', 'USA', 'CHL', 'ECU'], [{ type: 'chokepoint', route: 'panama', years: 1 }]) },
  { year: 1914, cat: 'politics', title: 'First World War begins', text: 'Ended the first era of globalisation.', ref: W('World_War_I') },
  { year: 1918, cat: 'demography', title: 'Influenza pandemic', text: 'Killed tens of millions of people worldwide.', ref: W('Spanish_flu') },
  { year: 1929, cat: 'economy', title: 'Great Depression begins', text: 'The deepest worldwide downturn of the 20th century.', ref: W('Great_Depression'), countries: ['USA'], sim: hist('The Depression is half as deep in the US', ['USA'], 1929, 1950, { kind: 'growth', pp: 3, years: 4 }) },
  { year: 1939, cat: 'politics', title: 'Second World War begins', text: 'The deadliest conflict in history (1939–1945).', ref: W('World_War_II') },
  { year: 1944, cat: 'economy', title: 'Bretton Woods conference', text: 'Created the IMF and the World Bank.', ref: W('Bretton_Woods_Conference') },
  { year: 1945, cat: 'politics', title: 'United Nations founded', text: '51 countries were founding members.', ref: W('United_Nations') },
  { year: 1947, cat: 'trade', title: 'GATT signed', text: 'The agreement that cut tariffs worldwide and later became the WTO.', ref: W('General_Agreement_on_Tariffs_and_Trade') },
  { year: 1947, cat: 'politics', title: 'Independence of India and Pakistan', text: 'The start of the main wave of decolonisation.', ref: W('Indian_independence_movement'), countries: ['IND', 'PAK'] },
  { year: 1947, cat: 'technology', title: 'Transistor invented at Bell Labs', text: 'The basis of modern electronics.', ref: W('Transistor'), countries: ['USA'], sim: hist('Computing arrives early', ['USA', 'GBR', 'DEU', 'JPN'], 1950, 2018, { kind: 'growth', pp: 0.5, years: 25 }) },
  { year: 1948, cat: 'economy', title: 'Marshall Plan begins', text: 'US aid for Western Europe’s reconstruction.', ref: W('Marshall_Plan'), countries: ['USA', 'DEU', 'FRA', 'GBR', 'ITA'], sim: hist('No Marshall Plan', ['DEU', 'FRA', 'ITA'], 1948, 1973, { kind: 'growth', pp: -0.5, years: 4 }) },
  { year: 1956, cat: 'trade', title: 'First container ship voyage', text: 'Standard containers later cut shipping costs sharply.', ref: W('Containerization'), countries: ['USA'] },
  { year: 1957, cat: 'trade', title: 'Treaty of Rome', text: 'Created the European Economic Community, forerunner of the EU.', ref: W('Treaty_of_Rome'), countries: ['FRA', 'DEU', 'ITA', 'BEL', 'NLD', 'LUX'], sim: hist('No European common market', ['FRA', 'DEU', 'ITA', 'BEL', 'NLD'], 1957, 2000, { kind: 'level', pct: -5, phase: 25 }) },
  { year: 1960, cat: 'environment', title: 'Green Revolution spreads', text: 'High-yield crops raised harvests, especially in Mexico and South Asia.', ref: W('Green_Revolution'), countries: ['MEX', 'IND', 'PAK'] },
  { year: 1960, cat: 'politics', title: 'Year of Africa', text: 'Seventeen African countries became independent.', ref: W('Year_of_Africa') },
  { year: 1969, cat: 'technology', title: 'First Moon landing; first ARPANET message', text: 'Two milestones for space and networking in one year.', ref: W('Apollo_11'), countries: ['USA'] },
  { year: 1971, cat: 'technology', title: 'First commercial microprocessor', text: 'The Intel 4004.', ref: W('Intel_4004'), countries: ['USA'] },
  { year: 1973, cat: 'economy', title: 'Oil crisis', text: 'An export embargo roughly quadrupled oil prices.', ref: W('1973_oil_crisis'), sim: scen('Oil price doubles', 5, ['USA', 'JPN', 'DEU', 'SAU', 'IND'], [{ type: 'commodity', commodity: 'oil', change: 100, years: 3 }]) },
  { year: 1974, cat: 'demography', title: 'World population reaches 4 billion', text: 'UN estimate.', ref: W('World_population_milestones') },
  { year: 1978, cat: 'economy', title: 'China begins reform and opening up', text: 'The start of four decades of very fast growth.', ref: W('Chinese_economic_reform'), countries: ['CHN'], sim: hist('China opens up 15 years earlier', ['CHN'], 1963, 2018, { kind: 'earlier', years: 15 }) },
  { year: 1986, cat: 'environment', title: 'Chernobyl disaster', text: 'The worst nuclear accident; it changed energy policy in many countries.', ref: W('Chernobyl_disaster'), countries: ['UKR', 'BLR'] },
  { year: 1987, cat: 'environment', title: 'Montreal Protocol', text: 'Global agreement that phased out ozone-depleting substances.', ref: W('Montreal_Protocol') },
  { year: 1989, cat: 'politics', title: 'Fall of the Berlin Wall', text: 'Led to German reunification in 1990 and the end of the Cold War.', ref: W('Fall_of_the_Berlin_Wall'), countries: ['DEU'] },
  { year: 1989, cat: 'technology', title: 'World Wide Web proposed', text: 'Tim Berners-Lee’s proposal at CERN.', ref: W('World_Wide_Web') },
  { year: 1991, cat: 'politics', title: 'Soviet Union dissolves', text: 'Fifteen independent countries emerged.', ref: W('Dissolution_of_the_Soviet_Union'), countries: ['RUS', 'UKR', 'KAZ'] },
  { year: 1992, cat: 'environment', title: 'Rio Earth Summit', text: 'The UN climate and biodiversity conventions were opened for signature.', ref: W('Earth_Summit'), countries: ['BRA'] },
  { year: 1994, cat: 'trade', title: 'NAFTA takes effect', text: 'Free trade between Canada, Mexico and the United States.', ref: W('North_American_Free_Trade_Agreement'), countries: ['CAN', 'MEX', 'USA'], sim: hist('NAFTA never happens', ['CAN', 'MEX', 'USA'], 1994, 2018, { kind: 'level', pct: -1.5, phase: 15 }) },
  { year: 1995, cat: 'trade', title: 'World Trade Organization founded', text: 'Replaced the GATT.', ref: W('World_Trade_Organization') },
  { year: 1997, cat: 'economy', title: 'Asian financial crisis', text: 'Currency collapses spread across East and Southeast Asia.', ref: W('1997_Asian_financial_crisis'), countries: ['THA', 'IDN', 'KOR', 'MYS'], sim: scen('Asian currency crisis today', 5, ['THA', 'IDN', 'KOR', 'MYS'], [{ type: 'currency', countries: ['THA', 'IDN', 'KOR', 'MYS'], change: 40 }, { type: 'growth', countries: ['THA', 'IDN', 'KOR', 'MYS'], delta: -8, years: 1 }]) },
  { year: 1999, cat: 'economy', title: 'Euro introduced', text: 'Notes and coins followed in 2002.', ref: W('Euro') },
  { year: 2001, cat: 'trade', title: 'China joins the WTO', text: 'Its share of world manufacturing exports then rose quickly.', ref: W('China_and_the_World_Trade_Organization'), countries: ['CHN'], sim: hist('China never joins the WTO', ['CHN'], 2001, 2020, { kind: 'growth', pp: -1, years: 10 }) },
  { year: 2003, cat: 'technology', title: 'Human Genome Project completed', text: 'About 92% of the genome; the rest was finished in 2022.', ref: W('Human_Genome_Project') },
  { year: 2007, cat: 'demography', title: 'Half the world lives in cities', text: 'UN estimate of when the urban share passed 50%.', ref: W('Urbanization') },
  { year: 2007, cat: 'technology', title: 'First iPhone released', text: 'Start of the modern smartphone era.', ref: W('IPhone_(1st_generation)'), countries: ['USA'] },
  { year: 2008, cat: 'economy', title: 'Global financial crisis', text: 'World output shrank in 2009.', ref: W('2008_financial_crisis'), countries: ['USA'], sim: scen('A 2008-size US recession today', 5, ['USA', 'CAN', 'MEX', 'DEU', 'CHN'], [{ type: 'growth', countries: ['USA'], delta: -4, years: 2 }]) },
  { year: 2011, cat: 'environment', title: 'Tōhoku earthquake and Fukushima accident', text: 'Japan shut its reactors; Germany sped up its nuclear exit.', ref: W('2011_T%C5%8Dhoku_earthquake_and_tsunami'), countries: ['JPN'] },
  { year: 2011, cat: 'demography', title: 'World population reaches 7 billion', text: 'UN estimate.', ref: W('World_population_milestones') },
  { year: 2015, cat: 'environment', title: 'Paris Agreement adopted', text: 'Goal: keep warming well below 2 °C.', ref: W('Paris_Agreement'), countries: ['FRA'] },
  { year: 2016, cat: 'politics', title: 'United Kingdom votes to leave the EU', text: 'It left the EU in January 2020.', ref: W('Brexit'), countries: ['GBR'] },
  { year: 2020, cat: 'demography', title: 'COVID-19 pandemic', text: 'Caused the sharpest one-year fall in world GDP since the Second World War.', ref: W('COVID-19_pandemic') },
  { year: 2021, cat: 'trade', title: 'Ever Given blocks the Suez Canal', text: 'Six days without passage held up hundreds of ships.', ref: W('2021_Suez_Canal_obstruction'), countries: ['EGY'] },
  { year: 2022, cat: 'politics', title: 'Russia invades Ukraine', text: 'Energy and grain prices jumped; wide sanctions followed.', ref: W('Russian_invasion_of_Ukraine'), countries: ['RUS', 'UKR'], sim: scen('Oil +50% and wheat +50%', 3, ['DEU', 'EGY', 'IND', 'USA', 'NOR'], [{ type: 'commodity', commodity: 'oil', change: 50, years: 1 }, { type: 'commodity', commodity: 'food', change: 50, years: 1 }]) },
  { year: 2022, cat: 'demography', title: 'World population reaches 8 billion', text: 'UN estimate.', ref: W('World_population_milestones') },
  { year: 2022, cat: 'technology', title: 'ChatGPT released', text: 'Brought generative AI to mass use.', ref: W('ChatGPT'), countries: ['USA'], sim: scen('AI adopted quickly worldwide', 15, ['USA', 'CHN', 'IND', 'DEU'], [{ type: 'module', module: 'technology', input: { tech: 'ai', adoption: 'fast', countries: 'world', start: 0 } }]) },
  { year: 2023, cat: 'demography', title: 'India becomes the most populous country', text: 'UN estimate: India passed China in 2023.', ref: W('Demographics_of_India'), countries: ['IND', 'CHN'] },
  { year: 2024, cat: 'environment', title: 'First calendar year above 1.5 °C', text: 'Global average temperature passed 1.5 °C above pre-industrial levels for one year.', ref: W('2024_in_climate_change') }
]
