import type { GameState, Player, SkillBookId, TrainingBookPreset } from './types.ts'
import { maxBooksForSeason, SEASON3_MAX_BOOKS } from './data/legend-skills.ts'
import { SKILLS, basicSkillsFor } from './data/skills.ts'
import { isExclusiveSkill } from './data/tsubasa-specials.ts'
import { untrainedPlayer } from './cards.ts'
import { bookKey } from './legend-books.ts'
import { bookName, canChooseTrainingBook } from './legend-learning.ts'
import { isYouthTrainee } from './youth.ts'

export const MAX_TRAINING_BOOK_PRESETS = 100
export const TRAINING_BOOK_PRESET_NAME_LIMIT = 30

function isPresetBookId(value: unknown): value is SkillBookId {
  return typeof value === 'string' && Object.hasOwn(SKILLS, value) && !isExclusiveSkill(value)
}

/** 方案是私人偏好，不代表拥有技能书；保存旧方案时允许暂缺库存。 */
export function normalizeTrainingBookPresets(value: unknown): TrainingBookPreset[] {
  if (!Array.isArray(value)) return []
  const ids = new Set<number>()
  const names = new Set<string>()
  const result: TrainingBookPreset[] = []
  for (const entry of value.slice(0, MAX_TRAINING_BOOK_PRESETS)) {
    if (!entry || !Number.isSafeInteger(entry.id) || entry.id < 1 || entry.id > MAX_TRAINING_BOOK_PRESETS || typeof entry.name !== 'string') continue
    const name = entry.name.trim()
    if (!name || name.length > TRAINING_BOOK_PRESET_NAME_LIMIT || ids.has(entry.id) || names.has(name.toLowerCase())) continue
    if (!Array.isArray(entry.bookIds) || !entry.bookIds.length || entry.bookIds.length > SEASON3_MAX_BOOKS || !entry.bookIds.every(isPresetBookId) || new Set(entry.bookIds).size !== entry.bookIds.length) continue
    ids.add(entry.id)
    names.add(name.toLowerCase())
    result.push({ id: entry.id, name, bookIds: [...entry.bookIds] })
  }
  return result
}

export function trainingBookPresets(game: GameState): TrainingBookPreset[] {
  return normalizeTrainingBookPresets(game.trainingBookPresets)
}

export function storeTrainingBookPreset(game: GameState, id: number | null, rawName: string, bookIds: SkillBookId[]): { preset?: TrainingBookPreset; error?: string } {
  const presets = trainingBookPresets(game)
  const previous = id === null ? null : presets.find(preset => preset.id === id)
  if (id !== null && !previous) return { error: '方案已不存在，请重新选择' }
  const name = rawName.trim()
  if (!name || name.length > TRAINING_BOOK_PRESET_NAME_LIMIT) return { error: `方案名称需为 1–${TRAINING_BOOK_PRESET_NAME_LIMIT} 字` }
  if (presets.some(preset => preset.id !== id && preset.name.toLowerCase() === name.toLowerCase())) return { error: '已存在同名技能书方案' }
  const max = maxBooksForSeason(Math.max(game.season?.index ?? 1, game.world?.seasonIndex ?? 1))
  // 允许重命名已有方案，即使当前赛季暂不能装备这么多本书。
  const limit = Math.max(max, previous?.bookIds.length ?? 0)
  if (!bookIds.length || bookIds.length > limit || new Set(bookIds).size !== bookIds.length) return { error: `方案需选择 1–${limit} 本不同的技能书` }
  const owned = new Set(game.legendBooks?.map(book => book.id))
  if (bookIds.some(book => !isPresetBookId(book) || (!owned.has(book) && !previous?.bookIds.includes(book)))) return { error: '只能加入库存中已有的技能书' }
  let nextId = id ?? 1
  if (id === null) {
    const used = new Set(presets.map(preset => preset.id))
    while (used.has(nextId)) nextId++
    if (nextId > MAX_TRAINING_BOOK_PRESETS) return { error: `最多可保存 ${MAX_TRAINING_BOOK_PRESETS} 套技能书方案` }
  }
  const preset = { id: nextId, name, bookIds: [...bookIds] }
  game.trainingBookPresets = previous ? presets.map(item => item.id === id ? preset : item) : [...presets, preset]
  return { preset }
}

export function removeTrainingBookPreset(game: GameState, id: number): void {
  game.trainingBookPresets = trainingBookPresets(game).filter(preset => preset.id !== id)
}

/** 只预览；必须整套可用才返回可写入该球员的书槽。 */
export function resolveTrainingBookPreset(game: GameState, player: Player, preset: TrainingBookPreset): { keys: string[]; errors: string[] } {
  if (isYouthTrainee(player)) return { keys: [], errors: ['正式提拔后才能套用技能书方案'] }
  const max = maxBooksForSeason(Math.max(game.season?.index ?? 1, game.world?.seasonIndex ?? 1))
  const errors: string[] = []
  const keys: string[] = []
  if (preset.bookIds.length > max) errors.push(`当前一轮最多带 ${max} 本技能书`)
  const base = untrainedPlayer(player)
  const basic = new Set(basicSkillsFor(base))
  for (const id of preset.bookIds) {
    const book = game.legendBooks?.find(item => item.id === id)
    const check = book ? canChooseTrainingBook(base, book) : null
    if (!book) errors.push(`${bookName(id)}：库存中没有这本书`)
    else if (basic.has(id)) errors.push(`${bookName(id)}：属于该球员的基础技能池`)
    else if (!check?.ok) errors.push(`${bookName(id)}：${check?.reason ?? '不可使用'}`)
    else keys.push(bookKey(book))
  }
  return { keys: errors.length ? [] : keys, errors }
}
