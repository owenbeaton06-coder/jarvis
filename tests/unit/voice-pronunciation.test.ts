// JARVIS Voice Engine: pronunciation intelligence (pure; no model needed).
import { describe, expect, it } from 'vitest'
import { kokoroPhonemes } from '../../src/main/voice/engine/kokoro'
import { ordinal, pronounce, words, year } from '../../src/main/voice/engine/pronunciation'
import { blendStyles, JARVIS_VOICE, PROFILES } from '../../src/main/voice/engine/identity'

describe('pronunciation', () => {
  it('numbers, ordinals and years the British way', () => {
    expect(words(123)).toBe('one hundred and twenty-three')
    expect(words(2026)).toBe('two thousand and twenty-six')
    expect(words(1_250_000)).toBe('one million two hundred and fifty thousand')
    expect(ordinal(21)).toBe('twenty-first')
    expect(ordinal(12)).toBe('twelfth')
    expect(year(1999)).toBe('nineteen ninety-nine')
    expect(year(2026)).toBe('twenty twenty-six')
    expect(year(2005)).toBe('two thousand and five')
  })
  it('dates in British order, times, money, percentages and units', () => {
    expect(pronounce('Due 2026-12-15.')).toBe('Due the fifteenth of December twenty twenty-six.')
    expect(pronounce('On December 3, 2026 we ship.')).toContain('the third of December twenty twenty-six')
    expect(pronounce('Meet at 14:30.')).toBe('Meet at two thirty in the afternoon.')
    expect(pronounce('Call at 9am.')).toBe('Call at nine A M.')
    expect(pronounce('It costs $1,234.50 today.')).toBe('It costs one thousand two hundred and thirty-four dollars and fifty cents today.')
    expect(pronounce('Revenue of £2.5bn.')).toBe('Revenue of two point five billion pounds.')
    expect(pronounce('Up 12.5% this year.')).toBe('Up twelve point five per cent this year.')
    expect(pronounce('Run 5 km at 18°C.')).toBe('Run 5 kilometres at 18 degrees Celsius.')
  })
  it('acronyms in their conventional spoken form, tickers, hockey terms and custom entries', () => {
    expect(pronounce('NASA and the CPU')).toBe('Nasa and the C P U')
    expect(pronounce('Ask JARVIS about the API')).toBe('Ask Jarvis about the A P I')
    expect(pronounce('Store it in SQL on macOS')).toBe('Store it in sequel on mac O S')
    expect(pronounce('Buy $AAPL (NASDAQ: MSFT)')).toBe('Buy ticker A A P L (NASDAQ M S F T)')
    expect(pronounce('His xG and GSAx in the NHL')).toBe('His expected goals and goals saved above expected in the N H L')
    expect(pronounce('Michkov scored', [{ term: 'Michkov', say: null, ipa: 'mˈɪtʃkɒf', category: 'hockey' }])).toBe('[Michkov](/mˈɪtʃkɒf/) scored')
    expect(pronounce('Ask Siobhan', [{ term: 'Siobhan', say: 'shiv-awn', ipa: null, category: 'name' }])).toBe('Ask shiv-awn')
  })
  it("applies Kokoro's phoneme conventions", () => {
    expect(kokoroPhonemes('ɹˈʌn rˈɛd xˈɑː')).toBe('ɹˈʌn ɹˈɛd kˈɑː')
  })
})

describe('JARVIS voice identity', () => {
  it('is versioned, provider-independent and blends a normalised original style', () => {
    expect(JARVIS_VOICE).toMatchObject({ id: 'jarvis-original', name: 'JARVIS Original Voice', direction: 'British Cinematic AI' })
    expect(Object.keys(JARVIS_VOICE.realisations.kokoro.blend)).toEqual(['bm_lewis', 'bm_george', 'bm_daniel'])
    const a = new Float32Array(4).fill(1)
    const b = new Float32Array(4).fill(3)
    expect(Array.from(blendStyles({ a, b }, { a: 3, b: 1 }))).toEqual([1.5, 1.5, 1.5, 1.5])
    expect(Object.keys(PROFILES)).toEqual(['conversation', 'briefing', 'critical', 'casual', 'research'])
    expect(PROFILES.briefing.gapMs).toBeGreaterThan(PROFILES.conversation.gapMs)
    expect(PROFILES.critical.speed).toBeGreaterThan(PROFILES.research.speed)
  })
})
