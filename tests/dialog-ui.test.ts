import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { ensureYouth, YOUTH_CAPACITY } from '../src/game/youth.ts'

beforeEach(() => {
  const store = new Map<string, string>()
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', {
    localStorage: storage,
    location: { search: '', hash: '', origin: 'http://localhost' },
    addEventListener() {},
    matchMedia: () => ({ matches: false }),
  })
  vi.stubGlobal('document', {
    documentElement: { dataset: {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('自绘确认与输入弹窗（脱离原生 window.confirm / window.prompt）', () => {
  it('不依赖 window.confirm / window.prompt 完成确认、取消、输入修改与覆盖重开', async () => {
    const dialog = await import('../src/ui/dialog.ts')
    let renders = 0
    dialog.setDialogRender(() => { renders += 1 })

    const pConfirm = dialog.confirmModal({
      kicker: '收到的转会报价',
      title: '确认接受报价？',
      message: '将以 5,000,000 卖给 曼城',
      confirmText: '确认接受',
      confirmTone: 'primary',
    })
    expect(dialog.isDialogOpen()).toBe(true)
    const confirmHtml = dialog.renderDialogModal()
    expect(confirmHtml).toContain('dialog-overlay')
    expect(confirmHtml).toContain('确认接受报价？')
    expect(confirmHtml).toContain('data-action="dialog-confirm"')
    expect(confirmHtml).toContain('data-action="dialog-cancel"')

    dialog.confirmCurrentDialog()
    await expect(pConfirm).resolves.toBe(true)
    expect(dialog.isDialogOpen()).toBe(false)
    expect(dialog.renderDialogModal()).toBe('')

    const pPrompt = dialog.promptModal({
      kicker: '青训营',
      title: '修改青训球员名字',
      message: '最多 8 字',
      defaultValue: '原名',
      maxLength: 8,
    })
    expect(dialog.renderDialogModal()).toContain('value="原名"')
    dialog.updateDialogInput('新星一号')
    expect(dialog.renderDialogModal()).toContain('value="新星一号"')
    dialog.confirmCurrentDialog()
    await expect(pPrompt).resolves.toBe('新星一号')

    const pCancel = dialog.promptModal({
      title: '取消测试',
      message: '点取消返回 null',
      defaultValue: 'A',
    })
    dialog.cancelCurrentDialog()
    await expect(pCancel).resolves.toBeNull()

    // 连续打开新弹窗时自动安全取消前一个，避免 Promise 悬挂
    const pFirst = dialog.confirmModal({ title: '旧弹窗', message: '将被取消' })
    const pSecond = dialog.confirmModal({ title: '新弹窗', message: '确认' })
    await expect(pFirst).resolves.toBe(false)
    dialog.confirmCurrentDialog()
    await expect(pSecond).resolves.toBe(true)
    expect(renders).toBeGreaterThanOrEqual(7)
  })

  it('青训营满员时在免费签入按钮旁给出明确提示原因', async () => {
    const { setGame, ui } = await import('../src/ui/state.ts')
    const { renderYouth } = await import('../src/ui/screens/youth.ts')
    const { onlineState } = await import('../src/online.ts')
    onlineState.status = 'offline'
    const now = Date.now()
    const game = createWorldGame(8092)
    game.season.fixtures.forEach((f) => { f.played = true })
    ensureYouth(game, now)
    const cand = structuredClone(game.youth!.members[0])
    cand.player.id = 'cand-full-1'
    game.youth!.intake.candidates = [cand]
    while (game.youth!.members.length < YOUTH_CAPACITY) {
      const clone = structuredClone(game.youth!.members[0])
      clone.player.id = `extra-${game.youth!.members.length}`
      game.youth!.members.push(clone)
    }
    setGame(game)
    ui.screen = 'youth'
    const html = renderYouth()
    expect(html).toContain(`青训营已满（${YOUTH_CAPACITY}/${YOUTH_CAPACITY} 人），需先正式提拔或解约 1 名在营球员`)
  })
})
