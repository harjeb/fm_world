import type { KitTemplateId } from '../game/club-cosmetics.ts'

/**
 * 球衣模板美术（SVG 大图 / 缩略图 / 战术板）：决定剪裁拼片、领型、滚边与面料暗纹。
 * 花纹、贴花在模板结构拼片之上叠加；Canvas 小图（队徽、2D 小人、3D 贴图）使用 KIT_TEMPLATES[id].cut 的简化轮廓。
 *
 * 坐标系与 club-kit.ts 轮廓一致（100×100）：衣身约 x 25–75、y 5–96，左右袖口沿 (3.5,23)→(12,46) 及其镜像。
 */

export type CollarKind = 'crew' | 'v' | 'polo' | 'mandarin' | 'laced' | 'overlap'
export type MetalKind = 'gold' | 'antique' | 'silver'

export type TemplateColors = {
  /** 用于 <defs> id 去重。 */
  id: string
  /** 是否背面视图（门襟、系带等正面细节不在背面画）。 */
  back: boolean
  /** 是否小尺寸紧凑渲染（隐藏极细面料噪点，保留主要剪裁与领型）。 */
  compact: boolean
  /** 俱乐部主色。 */
  base: string
  /** 压暗后的实际底色。 */
  tone: string
  /** 滚边纯色（可能是用户自选）。 */
  trim: string
  /** 滚边填充（未自定义滚边色且模板带金属质感时为金属渐变 url(#...)）。 */
  trimPaint: string
  /** 与底色高对比的撞色（暖白 / 深藏青）。 */
  contrast: string
  /** 底色加深 / 更深 / 提亮。 */
  dark: string
  deep: string
  light: string
  sleeveL: string
  sleeveR: string
}

export type TemplateArt = {
  overlay?: { color: string; opacity: number }
  collar: CollarKind
  /** 模板默认滚边色（未自定义时）；省略则用 KIT_TEMPLATES[id].trim。 */
  trim?: (base: string, contrast: string) => string
  /** 金属滚边渐变风格（仅在用户未自定义滚边色时生效）。 */
  metal?: MetalKind
  /** 不画默认袖口 / 下摆（模板自己画）。 */
  customCuffs?: boolean
  /** 不画默认垂直袖笼缝线（插肩袖模板自带斜肩缝）。 */
  raglan?: boolean
  defs?: (c: TemplateColors) => string
  /** 结构拼片与面料暗纹：画在花纹之下。 */
  under?: (c: TemplateColors) => string
  /** 滚边 / 门襟 / 袖环：画在花纹、贴花之上。 */
  over?: (c: TemplateColors) => string
}

type Pt = readonly [number, number]
const r2 = (n: number): number => Math.round(n * 100) / 100
const P = ([x, y]: Pt): string => `${r2(x)} ${r2(y)}`
const flip = ([x, y]: Pt): Pt => [100 - x, y]

/* 左袖口线：(3.5,23)→(12,46)；n 指向肩部。两端延长 3 个单位交给衣身裁切。 */
const CUFF_D: Pt = [0.3467, 0.938]
const CUFF_N: Pt = [0.938, -0.3467]
const CUFF_P0: Pt = [3.5 - CUFF_D[0] * 3, 23 - CUFF_D[1] * 3]
const CUFF_P1: Pt = [12 + CUFF_D[0] * 3, 46 + CUFF_D[1] * 3]
const off = (p: Pt, o: number): Pt => [p[0] + CUFF_N[0] * o, p[1] + CUFF_N[1] * o]

/** 与袖口平行的一条环带（左右袖对称）。 */
function sleeveRing(from: number, to: number): string {
  const left = [off(CUFF_P0, from), off(CUFF_P1, from), off(CUFF_P1, to), off(CUFF_P0, to)]
  const right = left.map(flip).reverse()
  return `M${left.map(P).join('L')}Z M${right.map(P).join('L')}Z`
}

/** 与下摆弧线平行的一条环带（y 为上沿）。 */
const hemRing = (y: number, h: number): string =>
  `M18 ${r2(y)}Q50 ${r2(y + 5.6)} 82 ${r2(y)}L82 ${r2(y + h)}Q50 ${r2(y + 5.6 + h)} 18 ${r2(y + h)}Z`

const lines = (count: number, fn: (i: number) => string): string => Array.from({ length: count }, (_, i) => fn(i)).join('')

/** 侧缝滚边（衣身两侧顺腰线内缩）。 */
const SIDE_PIPING = 'M28.6 42.5C28.4 60 27.6 77 26.2 96 M71.4 42.5C71.6 60 72.4 77 73.8 96'
/** 侧翼收腰暗色裁片。 */
const SIDE_PANELS = 'M25 40L30.8 43C30.4 61 30.8 78 33.4 97H18Z M75 40L69.2 43C69.6 61 69.2 78 66.6 97H82Z'
/** 插肩袖缝线：领口 → 腋下。 */
const RAGLAN_L = 'M41.2 5.4C35.8 14 29.4 28 25.5 41'
const RAGLAN_R = 'M58.8 5.4C64.2 14 70.6 28 74.5 41'

function facets(): { light: string; dark: string } {
  let light = ''
  let dark = ''
  const step = 8.5
  for (let row = 0, y = 12; y < 98; row++, y += step) {
    for (let col = 0, x = 22 - (row % 2) * (step / 2); x < 80; col++, x += step) {
      const a = `M${r2(x)} ${r2(y)}L${r2(x + step)} ${r2(y)}L${r2(x + step / 2)} ${r2(y + step)}Z`
      const b = `M${r2(x + step / 2)} ${r2(y + step)}L${r2(x + step)} ${r2(y)}L${r2(x + step * 1.5)} ${r2(y + step)}Z`
      if ((row + col) % 3 === 0) light += a
      else if ((row + col) % 3 === 1) dark += a
      if ((row + col) % 4 === 2) light += b
    }
  }
  return { light, dark }
}
const MASTER_FACETS = facets()

/** 金属渐变定义（供皇家金边、百年古金、殿堂铂金滚边使用）。 */
export function metalGradientDef(kind: MetalKind, id: string): string {
  const stops = kind === 'gold'
    ? [['0', '#fff4c4'], ['.28', '#d4a33b'], ['.54', '#fce28b'], ['.8', '#a8781f'], ['1', '#f5d477']]
    : kind === 'antique'
      ? [['0', '#efe0b8'], ['.3', '#b89248'], ['.56', '#dfc37d'], ['.82', '#8c692b'], ['1', '#d6b66f']]
      : [['0', '#ffffff'], ['.26', '#adbcd2'], ['.52', '#f4f8ff'], ['.78', '#8393ad'], ['1', '#e8effa']]
  return `<linearGradient id="metal-${id}" x1="0" y1="0" x2="1" y2="1">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`
}

export const KIT_TEMPLATE_ART: Readonly<Record<KitTemplateId, TemplateArt>> = {
  /* 1. 复古翻领经典款：90s 经典撞色翻领、双扣门襟、提花竖暗纹、袖口下摆复古双细环。 */
  kit_retro_collar: {
    collar: 'polo',
    customCuffs: true,
    under: (c) => `
      ${c.compact ? '' : `<path d="${lines(14, (i) => `M${r2(14 + i * 5.6)} 0h2.8v100h-2.8z`)}" fill="${c.deep}" opacity=".14"/>`}
      <path d="M0 0H100V12.5Q50 18 0 12.5Z" fill="${c.deep}" opacity=".18"/>`,
    over: (c) => `
      ${c.back ? '' : `
        <path d="M47.9 12.4h4.2v16.4h-4.2z" fill="${c.deep}" opacity=".62"/>
        <path d="M47.9 12.4v16.4M52.1 12.4v16.4" stroke="${c.trimPaint}" stroke-width=".45" opacity=".85"/>
        <circle cx="50" cy="18" r="1.05" fill="${c.trimPaint}" stroke="#0c1423" stroke-opacity=".35" stroke-width=".3"/>
        <circle cx="50" cy="24" r="1.05" fill="${c.trimPaint}" stroke="#0c1423" stroke-opacity=".35" stroke-width=".3"/>`}
      <path d="${sleeveRing(0, 3.6)}" fill="${c.trimPaint}"/>
      <path d="${sleeveRing(5.2, 6.4)}${sleeveRing(7.7, 8.9)}" fill="${c.trimPaint}"/>
      <path d="${hemRing(91, 7)}" fill="${c.trimPaint}"/>
      <path d="${hemRing(86.2, 1.2)}${hemRing(88.5, 1.2)}" fill="${c.trimPaint}"/>`,
  },

  /* 2. 剑条双拼主场款：经典半身撞色拼片、交叉配色袖片、肩部收边与中缝压线。 */
  kit_split_home: {
    collar: 'crew',
    trim: (_base, contrast) => contrast,
    customCuffs: true,
    under: (c) => `
      <path d="M50 0H100V100H50Z" fill="${c.contrast}"/>
      <path d="${c.sleeveR}" fill="${c.base}"/>
      <path d="${c.sleeveL}" fill="${c.contrast}"/>
      ${c.compact ? '' : `<path d="M48.6 0V100M51.4 0V100" stroke="#0c1423" stroke-opacity=".12" stroke-width=".35" stroke-dasharray="1.4 1.1"/>`}
      <path d="M50 0V100" stroke="#0c1423" stroke-opacity=".26" stroke-width=".7"/>`,
    over: (c) => `
      <path d="${sleeveRing(0, 3.8)}" fill="${c.trimPaint}"/>
      <path d="${sleeveRing(4.8, 5.7)}" fill="${c.dark}" opacity=".75"/>
      <path d="${hemRing(90.6, 7.6)}" fill="${c.trimPaint}" opacity=".94"/>`,
  },

  /* 3. 皇家金边礼服款：深邃底色、奢华菱格提花、侧翼收腰暗片、烫金 V 领与双层金边。 */
  kit_royal_gold: {
    overlay: { color: '#091122', opacity: 0.62 },
    collar: 'v',
    metal: 'gold',
    customCuffs: true,
    under: (c) => `
      ${c.compact ? '' : `<path d="${lines(24, (i) => `M${r2(-56 + i * 8.5)} 0l100 100`)}${lines(24, (i) => `M${r2(-56 + i * 8.5 + 100)} 0l-100 100`)}" fill="none" stroke="${c.light}" stroke-width=".45" opacity=".15"/>`}
      <path d="${SIDE_PANELS}" fill="${c.deep}" opacity=".68"/>
      <path d="M36 5.5L50 20.5L64 5.5" fill="none" stroke="${c.deep}" stroke-width="5" opacity=".48"/>`,
    over: (c) => `
      <path d="${SIDE_PIPING}" fill="none" stroke="${c.trimPaint}" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M26.8 19L26.2 41 M73.2 19L73.8 41" fill="none" stroke="${c.trimPaint}" stroke-width=".7" opacity=".85"/>
      <path d="${sleeveRing(0, 4.1)}" fill="${c.trimPaint}"/>
      <path d="${sleeveRing(5.4, 6.2)}" fill="${c.trimPaint}"/>
      <path d="${hemRing(90.6, 7.4)}" fill="${c.trimPaint}"/>
      <path d="${hemRing(87.4, .9)}" fill="${c.trimPaint}"/>`,
  },

  /* 4. 暗夜极光战袍款：暗黑底版、主色→青绿→星紫流动极光带、微光星点与冷光肩线。 */
  kit_night_aurora: {
    overlay: { color: '#060a19', opacity: 0.78 },
    collar: 'overlap',
    customCuffs: true,
    defs: (c) => `
      <linearGradient id="aur-${c.id}" x1="0" y1="1" x2="1" y2="0">
        <stop offset="0" stop-color="${c.base}" stop-opacity=".1"/>
        <stop offset=".32" stop-color="${c.base}" stop-opacity=".95"/>
        <stop offset=".64" stop-color="#6effdf" stop-opacity=".82"/>
        <stop offset="1" stop-color="#a78bfa" stop-opacity=".15"/>
      </linearGradient>
      <linearGradient id="aur2-${c.id}" x1="0" y1="1" x2="1" y2="0">
        <stop offset="0" stop-color="#a78bfa" stop-opacity=".05"/>
        <stop offset=".45" stop-color="#a78bfa" stop-opacity=".62"/>
        <stop offset=".8" stop-color="${c.base}" stop-opacity=".65"/>
        <stop offset="1" stop-color="#6effdf" stop-opacity="0"/>
      </linearGradient>`,
    under: (c) => `
      <path d="M-4 82C18 68 35 76 53 58S86 28 106 20V35C88 42 74 59 55 71S20 87 -4 97Z" fill="url(#aur-${c.id})"/>
      <path d="M-4 64C15 54 31 60 47 46S78 18 106 9V16C83 25 65 44 49 56S16 68 -4 72Z" fill="url(#aur2-${c.id})"/>
      <path d="M-4 90C24 81 46 86 66 72S95 50 106 44" fill="none" stroke="${c.trim}" stroke-width=".75" opacity=".65"/>
      ${c.compact ? '' : `<g fill="#fff" opacity=".6"><circle cx="35" cy="25" r=".6"/><circle cx="65" cy="33" r=".5"/><circle cx="58" cy="19" r=".4"/><circle cx="31" cy="49" r=".45"/><circle cx="70" cy="59" r=".55"/><circle cx="44" cy="39" r=".35"/><circle cx="15" cy="29" r=".45"/><circle cx="86" cy="27" r=".5"/></g>`}`,
    over: (c) => `
      <path d="M38.5 6.4C26 9.8 15 15 4.6 22.8 M61.5 6.4C74 9.8 85 15 95.4 22.8" fill="none" stroke="${c.trim}" stroke-width="2.6" stroke-linecap="round" opacity=".24"/>
      <path d="M38.5 6.4C26 9.8 15 15 4.6 22.8 M61.5 6.4C74 9.8 85 15 95.4 22.8" fill="none" stroke="${c.trim}" stroke-width=".95" stroke-linecap="round"/>
      <path d="${SIDE_PIPING}" fill="none" stroke="${c.trim}" stroke-width=".85" stroke-linecap="round" opacity=".82"/>
      <path d="${sleeveRing(0, 3.3)}" fill="${c.trim}" opacity=".95"/>
      <path d="${hemRing(91.4, 6.8)}" fill="${c.trim}" opacity=".92"/>`,
  },

  /* 5. 百年庆典纪念款：暖调复古底、细竖提花暗纹、深色肩部育克 + 古金压线、手工系带领、深色古金双环袖口。 */
  kit_centennial: {
    overlay: { color: '#2b2016', opacity: 0.24 },
    collar: 'laced',
    metal: 'antique',
    customCuffs: true,
    under: (c) => `
      ${c.compact ? '' : `<path d="${lines(32, (i) => `M${r2(i * 3.2)} 0h.45v100h-.45z`)}" fill="${c.light}" opacity=".17"/>`}
      <path d="M0 0H100V19.5Q50 28 0 19.5Z" fill="${c.deep}" opacity=".44"/>`,
    over: (c) => `
      <path d="M0 19.5Q50 28 100 19.5" fill="none" stroke="${c.trimPaint}" stroke-width="1.2"/>
      <path d="M0 21.6Q50 30.1 100 21.6" fill="none" stroke="${c.trimPaint}" stroke-width=".45" opacity=".88"/>
      <path d="${sleeveRing(0, 5)}" fill="${c.deep}" opacity=".88"/>
      <path d="${sleeveRing(0.9, 1.75)}${sleeveRing(3.25, 4.1)}" fill="${c.trimPaint}"/>
      <path d="${hemRing(89, 9.2)}" fill="${c.deep}" opacity=".88"/>
      <path d="${hemRing(90.2, .9)}${hemRing(92.6, .9)}" fill="${c.trimPaint}"/>
      ${c.back || c.compact ? '' : `<rect x="29.5" y="81.5" width="7.2" height="4.4" rx=".8" fill="${c.deep}" stroke="${c.trimPaint}" stroke-width=".55"/><path d="M31.4 83.7h3.4" stroke="${c.trimPaint}" stroke-width=".7" stroke-linecap="round"/>`}`,
  },

  /* 6. 殿堂大师典藏款：深色插肩袖与收腰侧翼拼接、立体几何切面暗纹、铂金立领与双线滚边。 */
  kit_master: {
    collar: 'mandarin',
    metal: 'silver',
    customCuffs: true,
    raglan: true,
    under: (c) => `
      ${c.compact ? '' : `<path d="${MASTER_FACETS.light}" fill="#fff" opacity=".06"/><path d="${MASTER_FACETS.dark}" fill="#000" opacity=".06"/>`}
      <path d="${RAGLAN_L}L0 62V0Z ${RAGLAN_R}L100 62V0Z" fill="${c.deep}"/>
      <path d="${SIDE_PANELS}" fill="${c.deep}"/>`,
    over: (c) => `
      <path d="${RAGLAN_L} ${RAGLAN_R}" fill="none" stroke="${c.trimPaint}" stroke-width="1.35" stroke-linecap="round"/>
      <path d="M37 7.2C25 10.6 15 15.8 5.2 23.2 M63 7.2C75 10.6 85 15.8 94.8 23.2" fill="none" stroke="${c.trimPaint}" stroke-width="1.15" stroke-linecap="round" opacity=".9"/>
      <path d="M36 9.8C24.5 13.2 15 18.2 6.2 25.4 M64 9.8C75.5 13.2 85 18.2 93.8 25.4" fill="none" stroke="${c.trimPaint}" stroke-width=".55" stroke-linecap="round" opacity=".7"/>
      <path d="M30.8 43C30.4 61 30.8 78 33.4 97 M69.2 43C69.6 61 69.2 78 66.6 97" fill="none" stroke="${c.trimPaint}" stroke-width=".85"/>
      <path d="${sleeveRing(0, 3.6)}" fill="${c.trimPaint}"/>
      <path d="${sleeveRing(4.8, 5.6)}" fill="${c.trimPaint}" opacity=".85"/>
      <path d="${hemRing(91.2, 6.8)}" fill="${c.trimPaint}"/>
      <path d="${hemRing(88.4, .95)}" fill="${c.trimPaint}"/>`,
  },
}

export function templateArt(id?: string): TemplateArt | undefined {
  return id && Object.hasOwn(KIT_TEMPLATE_ART, id) ? KIT_TEMPLATE_ART[id as KitTemplateId] : undefined
}

/* ---------------- 领型 ---------------- */

const NECK_INNER = 'M40 5Q50 12.5 60 5Q50 8.4 40 5Z'
const COLLAR_FRONT = 'M39.2 5.3Q50 14.6 60.8 5.3'
const COLLAR_BACK = 'M39.2 5.3Q50 9.4 60.8 5.3'
const COLLAR_POLO = 'M38.4 4.5L50 13.6L45.4 20L34.8 9.6Z M61.6 4.5L50 13.6L54.6 20L65.2 9.6Z'

/** 领口（画在衣身裁切之外、外轮廓描边之前）。 */
export function collarSvg(kind: CollarKind, back: boolean, paint: string, accentDark = '#0c1423'): string {
  if (back) {
    if (kind === 'mandarin') {
      return `<path d="M39.2 5.4Q50 9.5 60.8 5.4L60.2 3Q50 6.8 39.8 3Z" fill="${paint}" stroke="#0c1423" stroke-opacity=".38" stroke-width=".55"/>`
    }
    if (kind === 'polo') {
      return `<path d="M38.4 5Q50 9.6 61.6 5L60.6 2.8Q50 6.8 39.4 2.8Z" fill="${paint}" stroke="#0c1423" stroke-opacity=".38" stroke-width=".55"/>`
    }
    return `<path d="${COLLAR_BACK}" fill="none" stroke="${paint}" stroke-width="2.8" stroke-linecap="round"/>`
  }
  switch (kind) {
    case 'v':
      return `<path d="M40 5L50 16.4L60 5Q50 8.4 40 5Z" fill="#000" opacity=".42"/>
        <path d="M39.3 5.2L50 17.4L60.7 5.2" fill="none" stroke="${paint}" stroke-width="2.7" stroke-linejoin="round" stroke-linecap="round"/>
        <path d="M37.2 6L50 20.4L62.8 6" fill="none" stroke="${paint}" stroke-width=".75" stroke-linejoin="round" opacity=".92"/>`
    case 'overlap':
      return `<path d="M40 5Q50 14.5 60 5Q50 8.4 40 5Z" fill="#000" opacity=".44"/>
        <path d="M39.1 5.3Q45.5 14 52.8 14.6" fill="none" stroke="${paint}" stroke-width="2.5" stroke-linecap="round"/>
        <path d="M60.9 5.3Q54.5 14 47.2 14.6" fill="none" stroke="${paint}" stroke-width="2.5" stroke-linecap="round"/>
        <path d="M47 14.2L53 14.2" stroke="#0c1423" stroke-opacity=".35" stroke-width=".6"/>`
    case 'polo':
      return `<path d="${NECK_INNER}" fill="#000" opacity=".38"/>
        <path d="${COLLAR_POLO}" fill="${paint}" stroke="#0c1423" stroke-opacity=".38" stroke-width=".6"/>
        <path d="M36.3 9.2L45.4 18.2M63.7 9.2L54.6 18.2" fill="none" stroke="${accentDark}" stroke-opacity=".42" stroke-width=".75"/>`
    case 'mandarin':
      return `<path d="${NECK_INNER}" fill="#000" opacity=".38"/>
        <path d="M39.2 5.3Q50 14.2 60.8 5.3L60.1 2.6Q50 10.6 39.9 2.6Z" fill="${paint}" stroke="#0c1423" stroke-opacity=".42" stroke-width=".55"/>
        <path d="M49.1 10.4h1.8v3.4h-1.8z" fill="#0c1423" opacity=".5"/>`
    case 'laced':
      return `<path d="${NECK_INNER}" fill="#000" opacity=".38"/>
        <path d="M45 8.5L50 19.6L55 8.5Q50 10.6 45 8.5Z" fill="#000" opacity=".5"/>
        <path d="${COLLAR_FRONT}" fill="none" stroke="${paint}" stroke-width="2.6" stroke-linecap="round"/>
        <path d="M46.3 10.6L53.7 13.3M53.7 10.6L46.3 13.3M47.6 14.2L52.4 16.5M52.4 14.2L47.6 16.5" stroke="${paint}" stroke-width=".95" stroke-linecap="round"/>
        <path d="M45 8.5L50 19.6L55 8.5" fill="none" stroke="${paint}" stroke-width="1.05" stroke-linejoin="round"/>`
    default:
      return `<path d="${NECK_INNER}" fill="#000" opacity=".38"/>
        <path d="${COLLAR_FRONT}" fill="none" stroke="${paint}" stroke-width="2.8" stroke-linecap="round"/>`
  }
}
