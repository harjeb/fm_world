import fs from 'node:fs'
import path from 'node:path'

/**
 * 问小助手时按问题检索游戏本体源码片段，作为回答事实依据。
 * 仓库与生产镜像都携带 src/（见 Dockerfile），读取失败时小助手退回内置资料。
 */
type SourceChunk = { ref: string; text: string; terms: Map<string, number> }

const SOURCE_ROOTS = ['src'] as const
const SOURCE_SUFFIX = /\.(ts|tsx|md)$/u
const EXCLUDED = /(?:\.test\.tsx?|\.generated\.ts|pve-snapshots|node_modules|changelog\.ts)/iu
// changelog.ts 是历史版本说明，其中规则可能已被后续版本修改，不作为回答依据。
const CHUNK_LINES = 30
const MAX_CONTEXT_CHARS = 4_500
const MAX_CHUNKS = 14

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
  const refTerms = new Map<string, number>()
  for (const term of sourceTerms(relative)) refTerms.set(term, (refTerms.get(term) ?? 0) + 2)
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  const chunks: SourceChunk[] = []
  for (let start = 0; start < lines.length; start += CHUNK_LINES) {
    const text = lines.slice(start, start + CHUNK_LINES).join('\n')
    if (!text.trim()) continue
    const terms = new Map(refTerms)
    for (const term of sourceTerms(text)) terms.set(term, (terms.get(term) ?? 0) + 1)
    chunks.push({ ref: `${relative}:${start + 1}-${Math.min(lines.length, start + CHUNK_LINES)}`, text, terms })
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
        else if (SOURCE_SUFFIX.test(entry.name) && !EXCLUDED.test(full)) chunks.push(...readFileChunks(root, full))
      }
    }
    walk(root)
  }
  return chunks
}

/** 相关性打分后返回最相关的少量代码片段；检索不到时回空，模型继续用内置资料回答。 */
export function searchSource(question: string, index: readonly SourceChunk[], budget = MAX_CONTEXT_CHARS): string[] {
  const query = sourceTerms(question)
  if (!query.length || !index.length) return []
  const df = new Map<string, number>()
  for (const chunk of index) for (const term of query) if (chunk.terms.has(term)) df.set(term, (df.get(term) ?? 0) + 1)
  const total = index.length
  const ranked = index
    .map(chunk => {
      let score = 0
      for (const term of query) {
        const count = chunk.terms.get(term)
        if (!count) continue
        score += Math.log(1 + total / (1 + (df.get(term) ?? 0))) * Math.log1p(count)
      }
      return { chunk, score }
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
  const picks: string[] = []
  let used = 0
  for (const { chunk } of ranked) {
    const block = `【${chunk.ref}】\n${chunk.text}`
    if (used + block.length > budget || picks.length >= MAX_CHUNKS) break
    picks.push(block)
    used += block.length
  }
  return picks
}
