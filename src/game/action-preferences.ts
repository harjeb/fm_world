/**
 * 首发槽位个人行动偏好（5 档滑块：-2 / -1 / 0 / +1 / +2）。
 *
 * 设计原则：
 * - 绑定在阵型槽位（Lineup.slotPreferences[slotId]），随战术预设与备选战术槽保存，换人时替补自动继承。
 * - 默认全 0（缺省不写入对象），对未配置的旧档和默认阵容完全零影响。
 * - 仅影响引擎决策效用权重，不修改射门/传球/过人本身的基础成功率，保持自然取舍与对抗平衡。
 */
import type {
  FormationId,
  GkPreferenceKey,
  OutfieldPreferenceKey,
  PreferenceKey,
  PreferenceLevel,
  SlotActionPreferences,
} from './types.ts'
import { FORMATIONS } from './data/formations.ts'

export const PREFERENCE_LEVELS: readonly PreferenceLevel[] = [-2, -1, 0, 1, 2]

export const OUTFIELD_PREFERENCE_KEYS: readonly OutfieldPreferenceKey[] = [
  'shoot',
  'dribble',
  'passRisk',
  'cross',
  'forwardRun',
]

export const GK_PREFERENCE_KEYS: readonly GkPreferenceKey[] = [
  'gkDistribution',
  'gkRush',
]

export const ALL_PREFERENCE_KEYS: readonly PreferenceKey[] = [
  ...OUTFIELD_PREFERENCE_KEYS,
  ...GK_PREFERENCE_KEYS,
]

export const PREFERENCE_LEVEL_LABELS: Record<PreferenceLevel, string> = {
  [-2]: '极少',
  [-1]: '偏少',
  [0]: '默认',
  [1]: '偏多',
  [2]: '极多',
}

export interface PreferenceMeta {
  key: PreferenceKey
  label: string
  lowLabel: string
  highLabel: string
  desc: string
  gkOnly?: boolean
  levelLabels?: Record<PreferenceLevel, string>
}

export const PREFERENCE_META: Record<PreferenceKey, PreferenceMeta> = {
  shoot: {
    key: 'shoot',
    label: '射门欲望',
    lowLabel: '团队做球',
    highLabel: '见门就射',
    desc: '拉高后面对未出击门将或禁区边缘也更果断起脚、大幅减少门前回传；拉低后更倾向找机会更好的队友。',
  },
  dribble: {
    key: 'dribble',
    label: '盘带突破',
    lowLabel: '快速出球',
    highLabel: '爱带球突',
    desc: '拉高后前方有空当时更愿意自己带球推进突破；拉低后减少粘球，倾向一两脚出球。',
  },
  passRisk: {
    key: 'passRisk',
    label: '传球冒险度',
    lowLabel: '稳健控球',
    highLabel: '向前直塞',
    desc: '拉高后偏爱向前穿透传球与直塞并抑制无压回传；拉低后优先安全短传与控球倒脚。',
  },
  cross: {
    key: 'cross',
    label: '传中倾向',
    lowLabel: '少传中',
    highLabel: '多起球',
    desc: '拉高后在边路更果断起球找禁区队友；拉低后偏向地面配合、内切突破或自己射门。',
  },
  forwardRun: {
    key: 'forwardRun',
    label: '前插进攻',
    lowLabel: '拖后保护',
    highLabel: '积极压上',
    desc: '拉高后无球前插更频繁、进攻站位更靠前；拉低后留守身后防反击，节省体能。',
  },
  gkDistribution: {
    key: 'gkDistribution',
    label: '出球倾向',
    lowLabel: '短传组织',
    highLabel: '大脚反击',
    desc: '拉低后优先短传找后卫与后腰从后场组织；拉高后更倾向长传大脚直接找前场攻击手。',
    gkOnly: true,
    levelLabels: {
      [-2]: '极短传',
      [-1]: '偏短传',
      [0]: '默认',
      [1]: '偏长传',
      [2]: '大脚反击',
    },
  },
  gkRush: {
    key: 'gkRush',
    label: '出击积极度',
    lowLabel: '稳守门线',
    highLabel: '积极出击',
    desc: '拉高后更积极冲出禁区封堵单刀与高球（清道夫型）；拉低后稳守门线，减少出击被吊射风险。',
    gkOnly: true,
    levelLabels: {
      [-2]: '稳守门线',
      [-1]: '偏保守',
      [0]: '默认',
      [1]: '偏积极',
      [2]: '清道夫出击',
    },
  },
}

export interface PreferencePreset {
  id: string
  label: string
  desc: string
  gkOnly?: boolean
  values: SlotActionPreferences
}

export const PREFERENCE_PRESETS: readonly PreferencePreset[] = [
  { id: 'default', label: '默认', desc: '恢复该位置引擎默认决策', values: {} },
  {
    id: 'finisher',
    label: '果断终结',
    desc: '见门就射、减少回传、积极前插抢点',
    values: { shoot: 2, passRisk: 1, forwardRun: 1 },
  },
  {
    id: 'dribbler',
    label: '突破爆点',
    desc: '多盘带推进、少无谓传中、敢于起脚',
    values: { dribble: 2, shoot: 1, cross: -1, forwardRun: 1 },
  },
  {
    id: 'playmaker',
    label: '传控组织',
    desc: '少粘球、多送威胁直塞、团队做球',
    values: { shoot: -1, dribble: -1, passRisk: 1 },
  },
  {
    id: 'crosser',
    label: '边路传中',
    desc: '高频下底/提前起球传中、积极前插套边',
    values: { cross: 2, forwardRun: 1, shoot: -1 },
  },
  {
    id: 'anchor',
    label: '拖后防守',
    desc: '留守防反击、稳健短传出球、少粘球少浪射',
    values: { forwardRun: -2, passRisk: -1, dribble: -1, shoot: -1 },
  },
  { id: 'gk_default', label: '默认', desc: '恢复门将默认出球与出击策略', gkOnly: true, values: {} },
  {
    id: 'gk_sweeper',
    label: '清道夫出球',
    desc: '短传后场组织 + 积极出击封堵单刀',
    gkOnly: true,
    values: { gkDistribution: -2, gkRush: 2 },
  },
  {
    id: 'gk_direct',
    label: '守线大脚',
    desc: '稳守门线 + 长传大脚直接找前锋',
    gkOnly: true,
    values: { gkDistribution: 2, gkRush: -1 },
  },
]

export function preferenceKeysFor(isGk: boolean): readonly PreferenceKey[] {
  return isGk ? GK_PREFERENCE_KEYS : OUTFIELD_PREFERENCE_KEYS
}

export function preferencePresetsFor(isGk: boolean): PreferencePreset[] {
  return PREFERENCE_PRESETS.filter((preset) => Boolean(preset.gkOnly) === isGk)
}

export function isPreferenceLevel(value: unknown): value is PreferenceLevel {
  return typeof value === 'number' && Number.isInteger(value) && value >= -2 && value <= 2
}

export function preferenceValue(prefs: SlotActionPreferences | undefined, key: PreferenceKey): PreferenceLevel {
  const raw = prefs?.[key]
  return isPreferenceLevel(raw) ? raw : 0
}

export function preferenceLevelLabel(key: PreferenceKey, level: PreferenceLevel): string {
  return PREFERENCE_META[key].levelLabels?.[level] ?? PREFERENCE_LEVEL_LABELS[level]
}

export function normalizeSlotPreferences(raw: unknown, isGk: boolean): SlotActionPreferences | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const allowed = new Set<string>(preferenceKeysFor(isGk))
  const out: SlotActionPreferences = {}
  let count = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.has(key) || !isPreferenceLevel(value) || value === 0) continue
    out[key as PreferenceKey] = value
    count++
  }
  return count > 0 ? out : undefined
}

export function validateSlotPreferencesObject(
  raw: unknown,
  isGk: boolean,
  slotLabel = '该槽位',
): { ok: boolean; value?: SlotActionPreferences; errors: string[] } {
  if (raw === undefined || raw === null) return { ok: true, errors: [] }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: [`${slotLabel} 的行动偏好必须是键值对象`] }
  }
  const allowed = new Set<string>(preferenceKeysFor(isGk))
  const errors: string[] = []
  const out: SlotActionPreferences = {}
  let count = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.has(key)) {
      errors.push(`${slotLabel} 不支持行动偏好项：${key}`)
      continue
    }
    if (!isPreferenceLevel(value)) {
      errors.push(`${slotLabel} 的 ${key} 必须是 -2 到 2 的整数档位`)
      continue
    }
    if (value !== 0) {
      out[key as PreferenceKey] = value
      count++
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: count > 0 ? out : undefined, errors: [] }
}

export function validateLineupSlotPreferences(
  raw: unknown,
  formationId: FormationId,
): { ok: boolean; value?: Partial<Record<string, SlotActionPreferences>>; errors: string[] } {
  if (raw === undefined || raw === null) return { ok: true, errors: [] }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['slotPreferences 必须是槽位行动偏好映射对象'] }
  }
  const formation = FORMATIONS[formationId]
  if (!formation) return { ok: false, errors: [`未知阵型：${formationId}`] }
  const slotMap = new Map(formation.slots.map((slot) => [slot.id, slot]))
  const errors: string[] = []
  const out: Partial<Record<string, SlotActionPreferences>> = {}
  let count = 0
  for (const [slotId, entry] of Object.entries(raw as Record<string, unknown>)) {
    const slot = slotMap.get(slotId)
    if (!slot) {
      errors.push(`行动偏好包含不在当前阵型中的槽位：${slotId}`)
      continue
    }
    const checked = validateSlotPreferencesObject(entry, slot.position === 'GK', `槽位 ${slotId}`)
    if (!checked.ok) {
      errors.push(...checked.errors)
      continue
    }
    if (checked.value) {
      out[slotId] = checked.value
      count++
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: count > 0 ? out : undefined, errors: [] }
}

export function countCustomPreferences(prefs: SlotActionPreferences | undefined, isGk = false): number {
  if (!prefs) return 0
  let count = 0
  for (const key of preferenceKeysFor(isGk)) {
    if (preferenceValue(prefs, key) !== 0) count++
  }
  return count
}

export function summarizeSlotPreferences(prefs: SlotActionPreferences | undefined, isGk = false): string {
  if (!prefs) return ''
  const parts: string[] = []
  for (const key of preferenceKeysFor(isGk)) {
    const level = preferenceValue(prefs, key)
    if (level !== 0) parts.push(`${PREFERENCE_META[key].label}:${preferenceLevelLabel(key, level)}`)
  }
  return parts.join(' · ')
}

export function matchingPreferencePresetId(prefs: SlotActionPreferences | undefined, isGk: boolean): string | null {
  const keys = preferenceKeysFor(isGk)
  for (const preset of preferencePresetsFor(isGk)) {
    if (keys.every((key) => preferenceValue(prefs, key) === preferenceValue(preset.values, key))) {
      return preset.id
    }
  }
  return null
}

export function cloneSlotPreferencesMap(
  source: Partial<Record<string, SlotActionPreferences>> | undefined,
): Partial<Record<string, SlotActionPreferences>> | undefined {
  if (!source) return undefined
  const out: Partial<Record<string, SlotActionPreferences>> = {}
  let count = 0
  for (const [slotId, entry] of Object.entries(source)) {
    if (!entry) continue
    const clean: SlotActionPreferences = {}
    let inner = 0
    for (const [k, v] of Object.entries(entry)) {
      if (isPreferenceLevel(v) && v !== 0) {
        clean[k as PreferenceKey] = v
        inner++
      }
    }
    if (inner > 0) {
      out[slotId] = clean
      count++
    }
  }
  return count > 0 ? out : undefined
}
