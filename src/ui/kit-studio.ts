import { KIT_DECALS, KIT_DECAL_PLACEMENTS, KIT_PATTERNS, KIT_TEMPLATES, publicClubCosmetics, type KitDecalPlacement, type PublicClubCosmetics } from '../game/club-cosmetics.ts'
import { autoKitAccent, KIT_COLOR_SWATCHES, STARTER_KIT_DECALS, STARTER_KIT_PATTERNS, type KitDecalDef, type KitPatternDef } from '../game/kit-catalog.ts'
import { ACHIEVEMENTS } from '../game/achievements.ts'
import { PVE_KIT_SOURCES } from '../game/data/kit-rewards.ts'
import { decalSvg, jerseyPreview, jerseySymbol, jerseyToken, resolveKit, type ClubKit } from './club-kit.ts'
import { distinctKit, icon } from './components.ts'
import { esc, shortName } from './format.ts'
import { game, ui, type KitPreview, type KitStudioTab } from './state.ts'

/** 球衣工坊：模板 / 花纹 / 贴花 / 配色。已拥有的外观点击即装备；未解锁的点击只做预览。 */

type ColorField = 'kitPatternColor' | 'kitDecalColor' | 'kitTrimColor'

const TABS: readonly [KitStudioTab, string][] = [['pattern', '花纹'], ['decal', '贴花图案'], ['color', '自由配色'], ['template', '球衣模板']]
const COLOR_ROWS: readonly [ColorField, string, string][] = [
  ['kitPatternColor', '花纹颜色', '未装备花纹时不显示'],
  ['kitDecalColor', '贴花颜色', '未装备贴花时不显示'],
  ['kitTrimColor', '领口 / 袖口滚边', ''],
]

/** 工坊里拖动取色器时的临时颜色（尚未提交）。 */
const colorDraft: Partial<Record<ColorField, string>> = {}

export function setKitColorDraft(field: ColorField, value: string): void {
  colorDraft[field] = value
}

export function clearKitColorDraft(): void {
  for (const key of Object.keys(colorDraft) as ColorField[]) delete colorDraft[key]
}

function equippedKit(): ClubKit & PublicClubCosmetics {
  return publicClubCosmetics(game.cosmetics)
}

/** 当前展示的球衣 = 已装备 + 预览中的外观 + 正在拖动的颜色草稿。 */
export function studioKit(preview: KitPreview = ui.kitPreview): ClubKit {
  return { ...equippedKit(), ...preview, ...colorDraft }
}

function backPlayer(): { number: number | string; name: string } {
  const player = game.roster.find((item) => item.number === 10) ?? game.roster[0]
  return player ? { number: player.number, name: shortName(player.name) } : { number: 10, name: game.clubName }
}

/** 左侧舞台：正 / 背面大图 + 战术板小球衣效果。拖动取色器时只重绘这一块。 */
export function kitStage(color: string): string {
  const kit = studioKit()
  const back = backPlayer()
  const keeper = distinctKit('#f2b632', color)
  return `<div class="kit-stage-shirts">
      <figure>${jerseyPreview(color, kit, 'studio-front', '球衣正面')}<figcaption>正面</figcaption></figure>
      <figure>${jerseyPreview(color, kit, 'studio-back', '球衣背面', { view: 'back', number: back.number, name: back.name })}<figcaption>背面</figcaption></figure>
    </div>
    <div class="kit-stage-board" aria-label="战术板效果">
      ${jerseySymbol('kit-studio-token', color, kit)}${jerseySymbol('kit-studio-gk', keeper, {})}
      <span>${jerseyToken('kit-studio-token', color, kit, back.number, { text: '86', tier: 6 })}<small>战术板</small></span>
      <span>${jerseyToken('kit-studio-token', color, kit, 7, { text: '62', tier: 4 })}<small>球员</small></span>
      <span>${jerseyToken('kit-studio-gk', keeper, {}, 1, { text: '81', tier: 6 })}<small>门将</small></span>
    </div>`
}

const thumbCache = new Map<string, string>()
function cached(key: string, build: () => string): string {
  let html = thumbCache.get(key)
  if (html === undefined) {
    if (thumbCache.size > 400) thumbCache.clear()
    html = build()
    thumbCache.set(key, html)
  }
  return html
}

function kitRewardSource(id: string): string | undefined {
  const pve = PVE_KIT_SOURCES.get(id)
  if (pve === 'superLeague') return (game.world?.seasonIndex ?? game.season.index) < 6 ? '后续开放' : '传奇超级联赛完赛'
  if (pve === 'peak') return '巅峰之路首通'
  if (pve === 'legend') return '传奇挑战首胜'
  const def = ACHIEVEMENTS.find(item => item.reward.kitPattern === id || item.reward.kitDecal === id)
  if (!def) return undefined
  if (def.hidden && game.achievements?.unlocked?.[def.id] === undefined && !game.achievements?.claimed?.[def.id]) return '隐藏成就奖励'
  return `成就 · ${def.title}`
}

type Choice = { id: string; name: string; thumb: string; owned: boolean; source: string }

function choiceGrid(slot: keyof KitPreview, choices: Choice[], cls: string): string {
  const equipped = game.cosmetics?.[slot] ?? ''
  const previewing = ui.kitPreview[slot]
  return `<div class="kit-choice-grid ${cls}">${choices.map((item) => {
    const isEquipped = equipped === item.id
    const isPreview = previewing !== undefined && previewing === item.id
    const action = item.owned ? 'equip-club-cosmetics' : 'kit-preview'
    const status = isEquipped ? '已装备' : isPreview ? '预览中' : item.owned ? '' : item.source
    return `<button type="button" class="kit-choice${isEquipped ? ' equipped' : ''}${isPreview ? ' previewing' : ''}${item.owned ? '' : ' locked'}"
      data-action="${action}" data-cosmetic-slot="${slot}" data-cosmetic-id="${esc(item.id)}" aria-pressed="${isEquipped || isPreview}" ${isEquipped ? 'disabled' : ''}
      title="${esc(item.owned ? item.name : `${item.name} · ${item.source}（点击预览）`)}">
      ${item.thumb}<b>${esc(item.name)}</b>${status ? `<small>${esc(status)}</small>` : ''}${item.owned ? '' : `<span class="kit-lock" aria-hidden="true">${icon('lock', 11)}</span>`}
    </button>`
  }).join('')}</div>`
}

function patternTab(color: string): string {
  const owned = new Set<string>([...STARTER_KIT_PATTERNS, ...(game.cosmetics?.unlockedKitPatterns ?? [])])
  const kit = studioKit()
  const patternColor = kit.kitPatternColor
  const choices: Choice[] = [
    { id: '', name: '无花纹', owned: true, source: '', thumb: cached(`p||${color}`, () => jerseyPreview(color, {}, 'kp-none', '无花纹', { compact: true })) },
    ...(Object.entries(KIT_PATTERNS) as [string, KitPatternDef][]).map(([id, def]) => ({
      id, name: def.name, owned: owned.has(id),
      source: def.starter ? '新手赠送' : def.reserved ? '后续开放' : kitRewardSource(id) ?? '成就奖励',
      thumb: cached(`p|${id}|${color}|${patternColor ?? ''}`, () => jerseyPreview(color, { equippedKitPattern: id, kitPatternColor: patternColor }, `kp-${id}`, def.name, { compact: true })),
    })),
  ]
  const ownedCount = choices.filter((item) => item.id && item.owned).length
  return `<p class="hint flat">已拥有 ${ownedCount} / ${choices.length - 1} 款。未解锁的花纹可以点击预览上身效果，花纹颜色可在「自由配色」里随意调整。</p>
    ${choiceGrid('equippedKitPattern', choices, 'shirts')}`
}

function decalTab(color: string): string {
  const owned = new Set<string>([...STARTER_KIT_DECALS, ...(game.cosmetics?.unlockedKitDecals ?? [])])
  const kit = studioKit()
  const tone = resolveKit(color, kit).tone
  const ink = kit.kitDecalColor ?? autoKitAccent(tone)
  const tile = (inner: string) => `<span class="kit-decal-tile" style="background:${esc(tone)}"><svg viewBox="0 0 100 100" aria-hidden="true">${inner}</svg></span>`
  const choices: Choice[] = [
    { id: '', name: '无贴花', owned: true, source: '', thumb: tile('') },
    ...(Object.entries(KIT_DECALS) as [string, KitDecalDef][]).map(([id, def]) => ({
      id, name: def.name, owned: owned.has(id), source: def.starter ? '新手赠送' : def.reserved ? '后续开放' : kitRewardSource(id) ?? '活动奖励',
      thumb: cached(`d|${id}|${tone}|${ink}`, () => tile(decalSvg(def, ink, 50, 50, 78))),
    })),
  ]
  const placement = kit.kitDecalPlacement ?? 'chest'
  const ownedCount = choices.filter((item) => item.id && item.owned).length
  return `<div class="kit-placement">
      <span>贴花位置</span>
      <div class="seg" role="group" aria-label="贴花位置">${(Object.entries(KIT_DECAL_PLACEMENTS) as [KitDecalPlacement, { name: string }][]).map(([id, item]) =>
        `<button type="button" class="${placement === id ? 'active' : ''}" data-action="equip-club-cosmetics" data-cosmetic-slot="kitDecalPlacement" data-cosmetic-id="${id === 'chest' ? '' : id}" ${placement === id ? 'disabled' : ''}>${esc(item.name)}</button>`).join('')}</div>
    </div>
    <p class="hint flat">已拥有 ${ownedCount} / ${choices.length - 1} 款。可通过挑战和成就解锁；点击未拥有的贴花可预览上身效果。</p>
    ${choiceGrid('equippedKitDecal', choices, 'decals')}`
}

function templateTab(color: string): string {
  const owned = new Set(game.cosmetics?.unlockedKitTemplates ?? [])
  const choices: Choice[] = [
    { id: '', name: '标准款', owned: true, source: '', thumb: cached(`t||${color}`, () => jerseyPreview(color, {}, 'kt-none', '标准款', { compact: true })) },
    ...Object.entries(KIT_TEMPLATES).map(([id, def]) => ({
      id, name: def.name, owned: owned.has(id), source: `商店兑换 · ${def.price.toLocaleString()} 点`,
      thumb: cached(`t|${id}|${color}`, () => jerseyPreview(color, { equippedKitTemplate: id }, `kt-${id}`, def.name, { compact: true })),
    })),
  ]
  return `<p class="hint flat">球衣模板决定剪裁、领型和滚边，可与花纹、贴花自由叠加。</p>${choiceGrid('equippedKitTemplate', choices, 'shirts')}`
}

function colorTab(color: string): string {
  const kit = studioKit()
  const resolved = resolveKit(color, kit)
  const current: Record<ColorField, string> = {
    kitPatternColor: resolved.pattern?.color ?? kit.kitPatternColor ?? autoKitAccent(resolved.tone),
    kitDecalColor: resolved.decal?.color ?? kit.kitDecalColor ?? autoKitAccent(resolved.tone),
    kitTrimColor: resolved.trim,
  }
  const missing: Record<ColorField, boolean> = { kitPatternColor: !resolved.pattern, kitDecalColor: !resolved.decal, kitTrimColor: false }
  const saved = equippedKit()
  return `<p class="hint flat">球衣主色跟随俱乐部主色。花纹、贴花和滚边颜色可以从色板里挑，也可以用取色器自由选择；「默认」会恢复为自动搭配的对比色。</p>
    <div class="kit-colors">${COLOR_ROWS.map(([field, label, hint]) => `
      <div class="kit-color-row">
        <div class="kit-color-label"><b>${label}</b>${missing[field] && hint ? `<small>${hint}</small>` : ''}</div>
        <div class="kit-swatches" role="group" aria-label="${label}">
          ${KIT_COLOR_SWATCHES.map((hex) => `<button type="button" class="kit-swatch${saved[field] === hex ? ' selected' : ''}" style="--sw:${hex}" data-action="equip-club-cosmetics" data-cosmetic-slot="${field}" data-cosmetic-id="${hex}" aria-label="${label} ${hex}" aria-pressed="${saved[field] === hex}"></button>`).join('')}
          <label class="kit-picker" title="自由取色"><input type="color" data-kit-color="${field}" value="${esc(current[field])}" aria-label="${label}自由取色"><span style="--sw:${esc(current[field])}"></span></label>
          <button type="button" class="btn small ghost" data-action="equip-club-cosmetics" data-cosmetic-slot="${field}" data-cosmetic-id="" ${saved[field] ? '' : 'disabled'}>默认</button>
        </div>
      </div>`).join('')}
    </div>`
}

export function renderKitStudio(color: string): string {
  const tab = ui.kitStudioTab
  const previewNames = (Object.entries(ui.kitPreview) as [keyof KitPreview, string][]).map(([slot, id]) =>
    slot === 'equippedKitPattern' ? KIT_PATTERNS[id as keyof typeof KIT_PATTERNS]?.name
      : slot === 'equippedKitDecal' ? KIT_DECALS[id as keyof typeof KIT_DECALS]?.name
        : KIT_TEMPLATES[id as keyof typeof KIT_TEMPLATES]?.name).filter(Boolean)
  const body = tab === 'decal' ? decalTab(color) : tab === 'color' ? colorTab(color) : tab === 'template' ? templateTab(color) : patternTab(color)
  return `<section class="kit-studio">
    <div class="kit-stage">
      <div data-kit-stage>${kitStage(color)}</div>
      ${previewNames.length ? `<div class="kit-preview-banner"><span>预览中：${esc(previewNames.join(' + '))}<small>未解锁，仅预览，不会保存</small></span><button type="button" class="btn small" data-action="kit-preview-clear">退出预览</button></div>` : ''}
    </div>
    <div class="kit-workbench">
      <div class="seg kit-tabs" role="tablist" aria-label="球衣工坊">${TABS.map(([id, label]) =>
        `<button type="button" role="tab" class="${tab === id ? 'active' : ''}" aria-selected="${tab === id}" data-action="kit-studio-tab" data-kit-tab="${id}">${label}</button>`).join('')}</div>
      ${body}
    </div>
  </section>`
}
