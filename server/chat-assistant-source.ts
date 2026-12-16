import fs from 'node:fs'
import path from 'node:path'

/** 只索引经过选择的游戏逻辑，不读取账号、服务器配置、密钥、存档或整棵仓库。 */
type SourceChunk = { ref: string; file: string; text: string; terms: Map<string, number> }
type SourceTopic = { match: RegExp; files: readonly string[] }

// 这里限制的是可访问文件范围，不是代码字数。不得把账号、运维、未来赛季数据加进来。
const TOPICS: readonly SourceTopic[] = [
  { match: /战术|防线|逼抢|压迫|反击|反抢|控球|短传|长传|直传|中场|边路|传中|战术执行|战术风格/iu, files: [
    'src/game/pes/tactics.ts', 'src/game/pes/sim.ts', 'src/game/lineup-matchup.ts',
  ] },
  { match: /比赛计划|临场|动态|换人|备选战术|自定义条件|触发规则/iu, files: [
    'src/game/pes/tactical-plan.ts', 'src/game/pes/match-plan.ts',
  ] },
  { match: /比赛|战报|复盘|射门|射正|进球|丢球|点球|进攻|防守|控球|预期进球|xg|输球|赢球|输|赢/iu, files: [
    'src/game/review.ts', 'src/game/player-performance.ts', 'src/game/match/performance.ts', 'src/game/match/shooting.ts', 'src/game/match/team.ts', 'src/game/match/setup.ts',
  ] },
  { match: /阵容|阵型|首发|球员|位置|熟练度|门将|前锋|后卫|角色|职责|ca|战力|[345]-?[2345]-?[1234]/iu, files: [
    'src/game/squad.ts', 'src/game/detailed-positions.ts', 'src/game/scout-rating.ts', 'src/game/data/formations.ts', 'src/game/data/roles.ts', 'src/game/ca.ts', 'src/game/club-rating.ts', 'src/game/cards.ts',
  ] },
  { match: /培养|训练|球员卡|角色卡|分解|精力|技能书|技能槽|继承|技能学习|特性|属性|能力|加点|重点|球风|烙印|路线/iu, files: [
    'src/game/batch-training.ts', 'src/game/cards.ts', 'src/game/energy.ts', 'src/game/skill-categories.ts', 'src/game/data/attributes.ts', 'src/game/data/key-attrs.ts',
  ] },
  { match: /体能|体力|疲劳|恢复|精力|伤病|轮换|赛程/iu, files: [
    'src/game/condition.ts', 'src/game/energy.ts', 'src/game/match/setup.ts', 'src/game/match/time.ts',
  ] },
  { match: /转会|球探|竞拍|挂牌|自由球员|买人|出售|卖|推给\s*AI|9\s*折速卖|预算|工资|身价|合同/iu, files: [
    'src/game/market.ts', 'src/game/transfers.ts', 'src/game/transfer-selling.ts', 'src/game/auction.ts', 'src/game/pricing.ts', 'src/game/scouting.ts', 'src/game/scout-rating.ts',
  ] },
  { match: /青训|指导|提拔|小妖|新人/iu, files: [
    'src/game/youth.ts', 'src/game/youth-actions.ts', 'src/game/youth-guidance.ts',
  ] },
  { match: /杯赛|冠军杯|星联杯|联盟杯|社区杯|传奇杯|升级杯|资格|参赛/iu, files: [
    'src/game/cup-table.ts',
  ] },
  { match: /ffp|fpp|薪资帽|工资帽|财政公平|奢侈税|超帽|压帽|减帽|罚分|违规点|注册名[单额]|u20|20岁|免名额|免额|豁免|忠臣青训|青训减免/iu, files: [
    'src/game/ffp.ts', 'src/game/wages.ts',
  ] },
]
const ALLOWED_FILES = new Set(TOPICS.flatMap(topic => topic.files).map(file => path.resolve(file)))
const SOURCE_ROOTS = ['src'] as const
const CHUNK_LINES = 30

/** 拉丁词 + 汉字 bigram，中英混合的问题都能召回。 */
export function sourceTerms(query: string): string[] {
  const latin = query.toLowerCase().match(/[a-z0-9_]+/g) ?? []
  const cjk = [...query.matchAll(/[\p{Script=Han}]+/gu)].flatMap(run => {
    const chars = [...run[0]]
    return chars.length <= 1 ? chars : chars.slice(0, -1).map((char, index) => char + chars[index + 1])
  })
  return [...new Set([...latin, ...cjk])]
}

function readFileChunks(root: string, file: string): SourceChunk[] {
  const relative = path.relative(root, file).replace(/\\/g, '/')
  const canonical = path.resolve(file)
  const refTerms = new Map<string, number>()
  for (const term of sourceTerms(relative)) refTerms.set(term, (refTerms.get(term) ?? 0) + 2)
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  const chunks: SourceChunk[] = []
  for (let start = 0; start < lines.length; start += CHUNK_LINES) {
    const text = lines.slice(start, start + CHUNK_LINES).join('\n')
    const terms = new Map(refTerms)
    for (const term of sourceTerms(text)) terms.set(term, (terms.get(term) ?? 0) + 1)
    chunks.push({ ref: `${relative}:${start + 1}-${Math.min(lines.length, start + CHUNK_LINES)}`, file: canonical, text, terms })
  }
  return chunks
}

export function buildSourceIndex(roots: readonly string[] = SOURCE_ROOTS): SourceChunk[] {
  const chunks: SourceChunk[] = []
  for (const root of roots) {
    if (!fs.existsSync(root)) continue
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.isFile() && ALLOWED_FILES.has(path.resolve(full))) chunks.push(...readFileChunks(root, full))
      }
    }
    walk(root)
  }
  return chunks
}

/**
 * 命中主题关键词时直接按需读取对应白名单源码文件，避免为常规提问常驻构建全量 bigram 索引。
 * 未命中任何主题时返回 null，交由调用方按需回退到全文索引检索。
 */
export function searchTopicFiles(question: string, roots: readonly string[] = SOURCE_ROOTS): string[] | null {
  if (!sourceTerms(question).length) return []
  const matched = TOPICS.filter(topic => topic.match.test(question)).flatMap(topic => topic.files)
  if (!matched.length) return null
  const resolvedRoots = roots
    .map(root => ({ root, abs: path.resolve(root) }))
    .filter(({ abs }) => fs.existsSync(abs))
  if (!resolvedRoots.length) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const file of matched) {
    const abs = path.resolve(file)
    if (seen.has(abs) || !ALLOWED_FILES.has(abs)) continue
    seen.add(abs)
    const owner = resolvedRoots.find(({ abs: rootAbs }) => {
      const rel = path.relative(rootAbs, abs)
      return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
    })
    if (!owner || !fs.existsSync(abs)) continue
    const relative = path.relative(owner.root, abs).replace(/\\/g, '/')
    out.push(`【${relative}】\n${fs.readFileSync(abs, 'utf8')}`)
  }
  return out
}

/**
 * 优先按主题提供所选安全文件的完整源码；其余问题返回所有相关片段。
 * 不设置代码字符数或片段数上限；实际上下文窗口由外部模型决定。
 */
export function searchSource(question: string, index: readonly SourceChunk[]): string[] {
  const query = sourceTerms(question)
  if (!query.length || !index.length) return []
  const topicFiles = new Set(TOPICS.filter(topic => topic.match.test(question)).flatMap(topic => topic.files).map(file => path.resolve(file)))
  if (topicFiles.size) {
    const byFile = new Map<string, SourceChunk[]>()
    for (const chunk of index) {
      if (!topicFiles.has(chunk.file)) continue
      const list = byFile.get(chunk.file) ?? []
      list.push(chunk)
      byFile.set(chunk.file, list)
    }
    // 重组整份文件，既保留函数之间的上下文，也不重复计算字符预算。
    return [...byFile.values()].map(chunks => {
      const file = chunks[0].ref.replace(/:\d+-\d+$/u, '')
      return `【${file}】\n${chunks.map(chunk => chunk.text).join('\n')}`
    })
  }
  const df = new Map<string, number>()
  for (const chunk of index) for (const term of query) if (chunk.terms.has(term)) df.set(term, (df.get(term) ?? 0) + 1)
  const total = index.length
  return index.map(chunk => {
    let score = 0
    for (const term of query) {
      const count = chunk.terms.get(term)
      if (count) score += Math.log(1 + total / (1 + (df.get(term) ?? 0))) * Math.log1p(count)
    }
    return { chunk, score }
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score)
    .map(({ chunk }) => `【${chunk.ref}】\n${chunk.text}`)
}
