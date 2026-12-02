import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderTraining } from '../src/ui/screens/training.ts'
import { createTrainingSession, trainingActionsForSeason } from '../src/game/training.ts'
import { game, ui } from '../src/ui/state.ts'
import { basicSkillsFor } from '../src/game/data/skills.ts'
import { trainingBookLoadout } from '../src/ui/training-books.ts'
import { addLegendBook, bookKey } from '../src/game/legend-books.ts'

describe('培养技能书槽 UI', () => {
  it('开始培养前在培养面板下方醒目展示技能书槽，支持多种稀有度并去掉冗余说明', () => {
    game.legendBooks = [
      { id: 'lg_drill_master', tier: 'rainbow' },
      { id: 'lg_low_drive', tier: 'gold' },
      { id: 'lg_slide_tackle', tier: 'silver' },
    ]
    const player = game.roster.find((item) => item.positions.GK === 0)!
    ui.screen = 'training'
    ui.trainingPlayerId = player.id
    ui.trainingBookIds = ['lg_drill_master:rainbow']
    const html = renderTraining()
    expect(html).toContain('装备技能卡')
    expect(html).toContain('panel book-slot-panel')
    expect(html).toContain('data-training-book="lg_drill_master:rainbow"')
    expect(html).toContain('data-training-book="lg_slide_tackle:silver"')
    expect(html).toContain('skill-silver')
    expect(html).toContain('skill-gold')
    expect(html).toContain('skill-rainbow')
    expect(html).not.toContain('银书')
    expect(html).not.toContain('金书')
    expect(html).not.toContain('彩书')
    expect(html).toContain('<b class="book-name skill-rainbow">训练狂人</b>')
    expect(html).toContain('checked')
    expect(html).toContain('保存当前配置')
    expect(html).not.toContain('只有交流赛后触发学习')
    expect(html).not.toContain('50:30:20')
    expect(html).toContain('本位置基础技能池（6 项）')
    expect(html).toContain('未保存的修改')
    const gridTwoStart = html.indexOf('<div class="grid two">')
    const bookPanelStart = html.indexOf('<section class="panel book-slot-panel">')
    expect(gridTwoStart).toBeGreaterThan(-1)
    expect(bookPanelStart).toBeGreaterThan(html.indexOf('培养起点：原始属性'))
    const between = html.slice(gridTwoStart, bookPanelStart)
    expect(between).toContain('</div>')
  })

  it('培养起点的首列属性保留色条和内边距', () => {
    const previousPlayer = ui.trainingPlayerId
    try {
      ui.trainingPlayerId = game.roster.find((item) => item.positions.GK === 0)!.id
      const startPanel = renderTraining().match(/培养起点：原始属性[\s\S]*?<\/section>/)?.[0]
      expect(startPanel).toContain('<table class="dt plain"><tbody>')
      expect(startPanel).toContain('<tr><td class="attr-name" style="--attr-color:var(--attr-passing)">传球</td><td class="num">')
      const css = readFileSync('src/style.css', 'utf8')
      expect(css).toMatch(/\.dt\.plain td:first-child\s*\{\s*padding-left: 0;/)
      expect(css).toMatch(/\.dt\.plain td\.attr-name:first-child\s*\{[^}]*inset 3px[^}]*padding-left: 10px;/)
    } finally {
      ui.trainingPlayerId = previousPlayer
    }
  })

  it('单人装备按稀有度筛选，切换不会取消其他稀有度的选择', () => {
    const previousBooks = game.legendBooks
    const previous = { player: ui.trainingPlayerId, keys: ui.trainingBookIds, tier: ui.trainingBookTier }
    const player = game.roster.find((item) => item.positions.GK === 0)!
    try {
      game.legendBooks = [
        { id: 'lg_drill_master', tier: 'rainbow' },
        { id: 'lg_vision_master', tier: 'gold' },
        { id: 'lg_marathon', tier: 'silver' },
        { id: basicSkillsFor(player)[0], tier: 'gold' },
      ]
      ui.trainingPlayerId = player.id
      ui.trainingBookIds = ['lg_drill_master:rainbow', 'lg_vision_master:gold']
      ui.trainingBookTier = 'gold'
      const gold = renderTraining()
      expect(gold).toContain('data-training-book-tier="gold" class="active" aria-pressed="true">金色 1')
      expect(gold).toContain('data-training-book="lg_vision_master:gold" checked')
      expect(gold).not.toContain('data-training-book="lg_drill_master:rainbow"')
      expect(gold).not.toContain('data-training-book="lg_marathon:silver"')
      expect(gold).toContain('另有 1 张已选技能卡未显示，仍占用书槽。')
      expect(gold).toContain('保存当前配置')
      expect(gold).not.toContain('已不在库存')

      ui.trainingBookTier = 'silver'
      const silver = renderTraining()
      expect(silver).toContain('data-training-book="lg_marathon:silver"')
      expect(silver).not.toContain('data-training-book="lg_vision_master:gold"')
      expect(silver).toContain('另有 2 张已选技能卡未显示，仍占用书槽。')
      ui.trainingBookTier = 'rainbow'
      expect(renderTraining()).toContain('data-training-book="lg_drill_master:rainbow" checked')
      game.legendBooks = game.legendBooks.filter(book => book.tier !== 'silver')
      ui.trainingBookTier = 'silver'
      expect(renderTraining()).toContain('没有银色技能卡。')
      expect(ui.trainingBookIds).toEqual(['lg_drill_master:rainbow', 'lg_vision_master:gold'])
      ui.trainingBookTier = 'ALL'
      const all = renderTraining()
      expect(all).toContain('data-training-book-tier="ALL" class="active" aria-pressed="true">全部 2')
      expect(all).toContain('data-training-book="lg_drill_master:rainbow" checked')
      expect(all).toContain('data-training-book="lg_vision_master:gold" checked')
    } finally {
      game.legendBooks = previousBooks
      ui.trainingPlayerId = previous.player
      ui.trainingBookIds = previous.keys
      ui.trainingBookTier = previous.tier
    }
  })

  it('装备界面的未保存选择跟随稀有度升级，且只显示一本', () => {
    const previousBooks = game.legendBooks
    const player = game.roster.find((item) => item.positions.GK === 0)!
    try {
      game.legendBooks = [{ id: 'lg_drill_master', tier: 'gold' }]
      ui.trainingPlayerId = player.id
      ui.trainingBookIds = ['lg_drill_master:gold']
      addLegendBook(game, 'lg_drill_master', 'rainbow')
      const html = renderTraining()
      expect(ui.trainingBookIds).toEqual(['lg_drill_master:rainbow'])
      expect(html).toContain('data-training-book="lg_drill_master:rainbow" checked')
      expect(html).not.toContain('data-training-book="lg_drill_master:gold"')
    } finally {
      game.legendBooks = previousBooks
    }
  })

  it('按技能 ID 隐藏本位置基础池各档位，旧配置过滤并提示未保存，不修改库存', () => {
    const player = game.roster.find((item) => item.positions.GK === 0)!
    const basic = basicSkillsFor(player)[0]
    const other = basicSkillsFor({ positions: { GK: 1, CB: 0, W: 0, CM: 0, ST: 0 } })[0]
    const books = [
      { id: basic, tier: 'silver' as const }, { id: basic, tier: 'gold' as const }, { id: basic, tier: 'rainbow' as const },
      { id: other, tier: 'silver' as const }, { id: 'lg_drill_master' as const, tier: 'rainbow' as const },
    ]
    game.legendBooks = books
    game.trainingBooksByPlayer = { ...game.trainingBooksByPlayer, [player.id]: [bookKey(books[0]), bookKey(books[3])] }
    ui.trainingPlayerId = player.id
    ui.trainingBookIds = trainingBookLoadout(game, player.id)
    expect(ui.trainingBookIds).toEqual([bookKey(books[3])])
    const html = renderTraining()
    for (const book of books.slice(0, 3)) expect(html).not.toContain(`data-training-book="${bookKey(book)}"`)
    expect(html).toContain(`data-training-book="${bookKey(books[3])}"`)
    expect(html).toContain(`data-training-book="${bookKey(books[4])}"`)
    expect(html).toContain('旧配置中的本位置基础技能卡已从选择中移除')
    expect(html).toContain('未保存的修改')
    expect(game.legendBooks).toEqual(books)
    expect(game.trainingBooksByPlayer[player.id]).toEqual([bookKey(books[0]), bookKey(books[3])])
    delete game.trainingBooksByPlayer[player.id]
  })

  it('旧配置仅含已不在库存的基础技能卡时仍提示并可保存空配置', () => {
    const player = game.roster.find((item) => item.positions.GK > 0)!
    const key = `${basicSkillsFor(player)[0]}:gold`
    game.legendBooks = []
    game.trainingBooksByPlayer = { ...game.trainingBooksByPlayer, [player.id]: [key] }
    ui.trainingPlayerId = player.id
    ui.trainingBookIds = trainingBookLoadout(game, player.id)
    const html = renderTraining()
    expect(ui.trainingBookIds).toEqual([])
    expect(html).toContain('旧配置中的本位置基础技能卡已从选择中移除')
    expect(html).toContain('未保存的修改')
    expect(html).toContain('保存当前配置')
    expect(html).not.toContain(`data-training-book="${key}"`)
    delete game.trainingBooksByPlayer[player.id]
  })

  it('没书时显示多稀有度提示与入口；查看培养中书名与稀有度标签', () => {
    game.legendBooks = []
    const player = game.roster.find((item) => item.positions.GK === 0)!
    ui.trainingPlayerId = player.id
    ui.trainingBookIds = []
    let html = renderTraining()
    expect(html).toContain('装备技能卡')
    expect(html).toContain('还没有技能书')
    expect(html).toContain('银、金、彩')
    expect(html).toContain('前往挑战')
    delete game.training[player.id]
    game.legendBooks = [{ id: 'lg_drill_master', tier: 'rainbow' }]
    const session = createTrainingSession(player, 123, undefined, 1, game.legendBooks)
    game.training[player.id] = session
    session.books = []
    expect(renderTraining()).toContain('本轮未装备技能卡；交流赛后仍可学习')
    session.books = [...game.legendBooks]
    html = renderTraining()
    expect(html).toContain('本轮技能书槽')
    expect(html).toContain('skill-rainbow')
    expect(html).toContain('训练狂人')
    delete game.training[player.id]
  })

  it('第 3 赛季起装备技能卡与本轮书槽上限展示为 5，且允许勾选第 5 张卡', () => {
    const prevSeason = game.season.index
    const prevWorldSeason = game.world?.seasonIndex
    const player = game.roster.find((item) => item.positions.GK === 0)!
    const prevSkills = [...player.skills]
    const prevBaseSkills = player.baseSkills ? [...player.baseSkills] : undefined
    player.skills = []
    player.baseSkills = []
    const sixBooks = [
      { id: 'lg_drill_master' as const, tier: 'rainbow' as const },
      { id: 'lg_vision_master' as const, tier: 'rainbow' as const },
      { id: 'lg_marathon' as const, tier: 'rainbow' as const },
      { id: 'lg_low_drive' as const, tier: 'gold' as const },
      { id: 'lg_leader' as const, tier: 'gold' as const },
      { id: 'lg_calm_mind' as const, tier: 'gold' as const },
    ]
    game.legendBooks = sixBooks
    ui.screen = 'training'
    ui.trainingPlayerId = player.id
    delete game.training[player.id]

    try {
      // S2：选满 4 张后，即使隐藏其他稀有度，仍不能勾选第 5 张。
      game.season.index = 2
      if (game.world) game.world.seasonIndex = 2
      ui.trainingBookTier = 'gold'
      ui.trainingBookIds = sixBooks.slice(0, 4).map(bookKey)
      let html = renderTraining()
      expect(html).toContain('装备技能卡 <small>4 / 4</small>')
      expect(html).toContain('data-training-book="lg_leader:gold"  disabled')

      // S3：上限变为 5，选 4 张时第 5 张可勾选，选满 5 张后第 6 张禁用
      game.season.index = 3
      if (game.world) game.world.seasonIndex = 3
      html = renderTraining()
      expect(html).toContain('装备技能卡 <small>4 / 5</small>')
      expect(html).not.toContain('data-training-book="lg_leader:gold"  disabled')

      ui.trainingBookIds = sixBooks.slice(0, 5).map(bookKey)
      html = renderTraining()
      expect(html).toContain('装备技能卡 <small>5 / 5</small>')
      expect(html).toContain('data-training-book="lg_calm_mind:gold"  disabled')

      // S3 进行中培养展示 5 / 5
      const session = createTrainingSession(player, 456, undefined, 1, sixBooks.slice(0, 5), trainingActionsForSeason(3))
      game.training[player.id] = session
      html = renderTraining()
      expect(html).toContain('本轮技能书槽 <small>5 / 5</small>')
    } finally {
      delete game.training[player.id]
      ui.trainingBookTier = 'ALL'
      player.skills = prevSkills
      player.baseSkills = prevBaseSkills
      game.season.index = prevSeason
      if (game.world && prevWorldSeason !== undefined) game.world.seasonIndex = prevWorldSeason
    }
  })
})
