import { describe, expect, it } from 'vitest'
import {
  KIT_DECALS, KIT_PATTERNS, PUBLIC_CLUB_COSMETIC_FIELDS, ensureClubCosmetics, equipClubCosmetics, publicClubCosmetics, unlockKitDecal, unlockKitPattern,
  type ClubCosmeticsState,
} from '../src/game/club-cosmetics.ts'
import { KIT_DECAL_PLACEMENTS, autoKitAccent, autoKitTrim } from '../src/game/kit-catalog.ts'
import { jerseyPreview, jerseySymbol, jerseyToken, kitSvgLayers, resolveKit } from '../src/ui/club-kit.ts'

const owner = (cosmetics?: Partial<ClubCosmeticsState>) => ({ cosmetics: cosmetics as ClubCosmeticsState | undefined })

describe('kit catalog', () => {
  it('keeps the six released achievement patterns byte-identical', () => {
    expect(KIT_PATTERNS.feat_season_champion).toMatchObject({ name: '金星竖条纹', color: '#fbd469', path: 'M21 0h6v100h-6z M47 0h6v100h-6z M73 0h6v100h-6z' })
    expect(KIT_PATTERNS.feat_peak_80.path).toBe('M0 22l50 30 50-30v12L50 64 0 34z M0 40l50 30 50-30v4L50 74 0 44z')
    const released = Object.entries(KIT_PATTERNS).filter(([, def]) => !def.reserved).map(([id]) => id)
    expect(released.sort()).toEqual(['feat_league_unbeaten_15', 'feat_legend_splus_win', 'feat_peak_80', 'feat_rainbow_books_5', 'feat_season_100_goals', 'feat_season_champion'])
  })

  it('ships a large reserved library of patterns and decals with valid geometry', () => {
    const reservedPatterns = Object.values(KIT_PATTERNS).filter((def) => def.reserved)
    expect(reservedPatterns.length).toBeGreaterThanOrEqual(30)
    expect(Object.keys(KIT_DECALS).length).toBeGreaterThanOrEqual(30)
    for (const def of Object.values(KIT_PATTERNS)) {
      expect(def.path).toMatch(/^M/)
      expect(def.path).not.toMatch(/NaN|undefined|Infinity/)
    }
    for (const def of Object.values(KIT_DECALS)) {
      expect(def.reserved).toBe(true)
      expect(def.parts.length).toBeGreaterThan(0)
      for (const part of def.parts) {
        expect(part).toMatch(/^M/)
        expect(part).not.toMatch(/NaN|undefined|Infinity/)
      }
    }
    expect(new Set(Object.values(KIT_PATTERNS).map((def) => def.name)).size).toBe(Object.keys(KIT_PATTERNS).length)
    expect(new Set(Object.values(KIT_DECALS).map((def) => def.name)).size).toBe(Object.keys(KIT_DECALS).length)
  })

  it('picks readable automatic accent and trim colours', () => {
    expect(autoKitTrim('#ffffff')).toBe('#1b2433')
    expect(autoKitTrim('#0b3d91')).toBe('#f4f7fb')
    expect(autoKitAccent('#f4f4f0')).not.toBe(autoKitAccent('#111827'))
    expect(autoKitAccent('not-a-colour')).toMatch(/^#[\da-f]{6}$/)
  })
})

describe('kit cosmetics equip & public projection', () => {
  it('migrates old cosmetics without a decal inventory', () => {
    const legacy = owner({ unlockedTitles: [], unlockedKitPatterns: ['feat_peak_80'], unlockedKitTemplates: [], unlockedNameStyles: [] })
    expect(ensureClubCosmetics(legacy).unlockedKitDecals).toEqual([])
    expect(publicClubCosmetics(legacy.cosmetics)).toEqual({})
  })

  it('requires decals to be unlocked before equipping them', () => {
    const game = owner()
    expect(equipClubCosmetics(game, { equippedKitDecal: 'kd_dragon' })).toEqual({ ok: false, error: '该俱乐部外观尚未解锁' })
    expect(unlockKitDecal(game, 'kd_dragon')).toBe(true)
    expect(unlockKitDecal(game, 'kd_dragon')).toBe(false)
    expect(unlockKitDecal(game, 'kd_unknown')).toBe(false)
    expect(equipClubCosmetics(game, { equippedKitDecal: 'kd_dragon' }).ok).toBe(true)
    expect(publicClubCosmetics(game.cosmetics).equippedKitDecal).toBe('kd_dragon')
  })

  it('reserved patterns become equippable once a future reward unlocks them', () => {
    const game = owner()
    expect(equipClubCosmetics(game, { equippedKitPattern: 'kp_waves' }).ok).toBe(false)
    expect(unlockKitPattern(game, 'kp_waves')).toBe(true)
    expect(equipClubCosmetics(game, { equippedKitPattern: 'kp_waves' }).ok).toBe(true)
  })

  it('lets everyone recolour freely but validates colours and placements', () => {
    const game = owner()
    expect(equipClubCosmetics(game, { kitPatternColor: '#FFAA00', kitDecalColor: '#112233', kitTrimColor: '#abcdef', kitDecalPlacement: 'watermark' }).ok).toBe(true)
    expect(publicClubCosmetics(game.cosmetics)).toEqual({ kitPatternColor: '#ffaa00', kitDecalColor: '#112233', kitTrimColor: '#abcdef', kitDecalPlacement: 'watermark' })
    for (const bad of [{ kitPatternColor: 'red' }, { kitTrimColor: '#12345' }, { kitDecalColor: 'url(#x)' }, { kitDecalPlacement: 'sleeve' }, { kitPatternColor: 5 }]) {
      expect(equipClubCosmetics(game, bad)).toEqual({ ok: false, error: '球衣配色无效' })
    }
    expect(equipClubCosmetics(game, { kitPatternColor: null, kitDecalPlacement: null }).ok).toBe(true)
    expect(publicClubCosmetics(game.cosmetics)).toEqual({ kitDecalColor: '#112233', kitTrimColor: '#abcdef' })
  })

  it('drops forged style values from public projections', () => {
    const forged = { kitPatternColor: '"/><script>', kitDecalPlacement: 'everywhere', equippedKitDecal: 'kd_nope', kitTrimColor: '#00ff00' } as never
    expect(publicClubCosmetics(forged)).toEqual({ kitTrimColor: '#00ff00' })
  })

  it('lists every public field for shared-world sync', () => {
    expect([...PUBLIC_CLUB_COSMETIC_FIELDS].sort()).toEqual([
      'equippedKitDecal', 'equippedKitPattern', 'equippedKitTemplate', 'equippedNameStyle', 'equippedTitle',
      'kitDecalColor', 'kitDecalPlacement', 'kitPatternColor', 'kitTrimColor',
    ])
  })
})

describe('kit rendering', () => {
  it('applies custom pattern, decal and trim colours', () => {
    const kit = { equippedKitPattern: 'kp_hoops', kitPatternColor: '#ff0000', equippedKitDecal: 'kd_star', kitDecalColor: '#00ff00', kitTrimColor: '#0000ff' }
    const svg = jerseyPreview('#ffffff', kit, 'test', '测试')
    expect(svg).toContain('fill="#ff0000"')
    expect(svg).toContain('fill="#00ff00" fill-rule="evenodd"')
    expect(svg).toContain('fill="#0000ff"')
    const r = resolveKit('#ffffff', kit)
    expect(r.decal).toMatchObject({ ...KIT_DECAL_PLACEMENTS.chest, color: '#00ff00' })
  })

  it('falls back to automatic contrast colours and keeps legacy pattern colours', () => {
    expect(resolveKit('#ffffff', { equippedKitPattern: 'kp_hoops' }).pattern?.color).toBe(autoKitAccent('#ffffff'))
    expect(resolveKit('#ffffff', { equippedKitPattern: 'feat_season_champion' }).pattern?.color).toBe('#fbd469')
    expect(resolveKit('#123456', { equippedKitDecal: 'kd_star', kitDecalPlacement: 'watermark' }).decal).toMatchObject({ size: 64, opacity: 0.24 })
  })

  it('renders a back view with name and number, and hides chest decals on the back', () => {
    const svg = jerseyPreview('#0b3d91', { equippedKitDecal: 'kd_star' }, 'back', '背面', { view: 'back', number: 10, name: 'Messi' })
    expect(svg).toContain('>MESSI<')
    expect(svg).toContain('>10<')
    expect(svg).not.toContain('fill-rule="evenodd"')
  })

  it('escapes ids/labels and reuses one symbol for board tokens', () => {
    const symbol = jerseySymbol('kit-a', '#c8102e', { equippedKitPattern: 'kp_checker' })
    expect(symbol.match(/<symbol /g)).toHaveLength(1)
    const token = jerseyToken('kit-a', '#c8102e', {}, '<9>')
    expect(token).toContain('href="#kit-a"')
    expect(token).toContain('&lt;9&gt;')
    expect(token).not.toContain('kp_checker')
  })

  it('crest layers use the club colour for automatic pattern colours', () => {
    expect(kitSvgLayers({ equippedKitPattern: 'kp_hoops' }, '#ffffff')).toContain(`fill="${autoKitAccent('#ffffff')}"`)
  })
})
