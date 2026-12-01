import { describe, expect, it } from 'vitest'
import { applyTrainingBookPreset, setTrainingBookLoadout, trainingBookLoadout } from '../src/game/actions.ts'
import { addLegendBook } from '../src/game/legend-books.ts'
import { createInitialGame } from '../src/game/state.ts'
import { createTrainingSession } from '../src/game/training.ts'
import { MAX_TRAINING_BOOK_PRESETS, normalizeTrainingBookPresets, removeTrainingBookPreset, storeTrainingBookPreset, trainingBookPresets } from '../src/game/training-book-presets.ts'

const setup = () => {
  const game = createInitialGame(12)
  addLegendBook(game, 'lg_drill_master', 'gold')
  addLegendBook(game, 'lg_physical_gift', 'gold')
  addLegendBook(game, 'lg_vision_master', 'silver')
  return game
}

describe('技能书方案库', () => {
  it('能保存多套独立方案、修改名字与配书；改删不反向修改球员配置或正在培养的快照', () => {
    const game = setup()
    const [a, b] = game.roster.filter(p => !p.positions.GK)
    const first = storeTrainingBookPreset(game, null, '  高压边锋 ', ['lg_physical_gift', 'lg_drill_master']).preset!
    const second = storeTrainingBookPreset(game, null, '组织核心', ['lg_vision_master']).preset!
    expect(first.name).toBe('高压边锋')
    expect(second.id).not.toBe(first.id)
    expect(storeTrainingBookPreset(game, null, '高压边锋', ['lg_drill_master']).error).toContain('同名')
    expect(trainingBookLoadout(game, a.id)).toEqual([])
    const oldBook = game.legendBooks!.find(book => book.id === 'lg_vision_master')!
    game.training[a.id] = createTrainingSession(a, 133, undefined, 1, [oldBook])
    for (const player of [a, b]) {
      expect(applyTrainingBookPreset(game, player.id, first.id).ok).toBe(true)
      expect(trainingBookLoadout(game, player.id)).toEqual(['lg_physical_gift:gold', 'lg_drill_master:gold'])
    }
    expect(storeTrainingBookPreset(game, first.id, '边路培养', ['lg_drill_master']).preset?.id).toBe(first.id)
    expect(trainingBookPresets(game).map(item => item.name)).toEqual(['边路培养', '组织核心'])
    removeTrainingBookPreset(game, first.id)
    expect(trainingBookLoadout(game, a.id)).toEqual(['lg_physical_gift:gold', 'lg_drill_master:gold'])
    expect(game.training[a.id].books).toEqual([oldBook])
    expect(trainingBookPresets(game)).toEqual([second])
  })

  it('套用时使用当前档位；任意一本位置不匹配或缺货时不覆盖原配置', () => {
    const game = setup()
    const keeper = game.roster.find(p => p.positions.GK > 0)!
    expect(setTrainingBookLoadout(game, keeper.id, ['lg_vision_master:silver']).ok).toBe(true)
    const field = storeTrainingBookPreset(game, null, '外场专项', ['lg_physical_gift', 'lg_drill_master']).preset!
    const any = storeTrainingBookPreset(game, null, '专项', ['lg_drill_master']).preset!
    expect(applyTrainingBookPreset(game, keeper.id, field.id).error).toContain('位置不匹配')
    expect(trainingBookLoadout(game, keeper.id)).toEqual(['lg_vision_master:silver'])
    addLegendBook(game, 'lg_drill_master', 'rainbow')
    expect(applyTrainingBookPreset(game, keeper.id, any.id).ok).toBe(true)
    expect(trainingBookLoadout(game, keeper.id)).toEqual(['lg_drill_master:rainbow'])
    game.legendBooks = game.legendBooks!.filter(book => book.id !== 'lg_vision_master')
    expect(storeTrainingBookPreset(game, null, '不在库存', ['lg_vision_master']).error).toContain('库存')
    const missing = { id: 12, name: '旧方案', bookIds: ['lg_vision_master'] } as const
    game.trainingBookPresets!.push({ ...missing, bookIds: [...missing.bookIds] })
    expect(applyTrainingBookPreset(game, keeper.id, missing.id).error).toContain('库存中没有')
    expect(trainingBookLoadout(game, keeper.id)).toEqual(['lg_drill_master:rainbow'])
  })

  it('限制名称、槽数和方案总量，忽略旧档的无效数据', () => {
    const game = setup()
    expect(storeTrainingBookPreset(game, null, '   ', ['lg_drill_master']).error).toContain('名称')
    expect(storeTrainingBookPreset(game, null, '重复', ['lg_drill_master', 'lg_drill_master']).error).toContain('不同')
    expect(normalizeTrainingBookPresets(undefined)).toEqual([])
    expect(normalizeTrainingBookPresets([
      { id: 1, name: '  合法  ', bookIds: ['lg_drill_master'], private: true },
      { id: 1, name: '编号重复', bookIds: ['lg_drill_master'] },
      { id: 2, name: '假书', bookIds: ['__proto__'] },
      { id: 3, name: '合法', bookIds: ['lg_vision_master'] }, null,
    ])).toEqual([{ id: 1, name: '合法', bookIds: ['lg_drill_master'] }])
    for (let i = 1; i <= MAX_TRAINING_BOOK_PRESETS; i++) expect(storeTrainingBookPreset(game, null, `方案 ${i}`, ['lg_drill_master']).preset?.id).toBe(i)
    expect(storeTrainingBookPreset(game, null, '太多', ['lg_drill_master']).error).toContain('最多')
    game.season.index = 3
    addLegendBook(game, 'lg_calm_mind', 'gold')
    addLegendBook(game, 'lg_leader', 'gold')
    const wide = storeTrainingBookPreset(game, 1, '大套', ['lg_drill_master', 'lg_physical_gift', 'lg_vision_master', 'lg_calm_mind', 'lg_leader']).preset!
    expect(wide.bookIds).toHaveLength(5)
    game.season.index = 1
    expect(applyTrainingBookPreset(game, game.roster[0].id, wide.id).error).toContain('最多带 4 本')
  })
})
