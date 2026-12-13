import type { AITeam } from './types.ts'

type Content = { version: number; hash: string; legends: Record<string, AITeam>; peak: Record<string, AITeam>; cups: Record<string, AITeam> }
let content: Content | undefined
let loading: Promise<void> | undefined
const NODE_PVE_IDLE_MS = 5 * 60_000
let nodeIdleMs = NODE_PVE_IDLE_MS
let idleTimer: ReturnType<typeof setTimeout> | null = null
export const PVE_CONTENT_VERSION = 2
export let PVE_CONTENT_HASH = ''
export const pveContentReady = () => !!content

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
}

export function releasePveContent(): void {
  clearIdleTimer()
  content = undefined
  loading = undefined
}

export function setPveContentIdleMs(ms: number): void {
  nodeIdleMs = ms
  if (content && typeof window === 'undefined') touchNodeIdle()
}

function touchNodeIdle(): void {
  if (typeof window !== 'undefined') return
  clearIdleTimer()
  if (nodeIdleMs <= 0) return
  idleTimer = setTimeout(() => {
    idleTimer = null
    content = undefined
    loading = undefined
  }, nodeIdleMs)
  idleTimer.unref?.()
}

/** 按需加载完整快照；友谊赛/普通游戏首屏不必下载全部历史球队数据，服务端闲置后自动释放。 */
export function loadPveContent(): Promise<void> {
  if (content) {
    touchNodeIdle()
    return Promise.resolve()
  }
  const url = new URL('./data/pve-snapshots.generated.json', import.meta.url)
  // 浏览器直接读取 JSON 资产，避免把 7 MB JSON 编译成数十 MB 的开发期 JS/source map。
  return loading ??= (typeof window === 'undefined' && typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function'
    ? Promise.resolve().then(() => {
      const fs = process.getBuiltinModule('fs') as typeof import('node:fs')
      if (fs.existsSync(url)) return JSON.parse(fs.readFileSync(url, 'utf8'))
      const path = process.getBuiltinModule('path') as typeof import('node:path')
      const nodeUrl = process.getBuiltinModule('url') as typeof import('node:url')
      const fallback = path.resolve(path.dirname(nodeUrl.fileURLToPath(import.meta.url)), '../src/game/data/pve-snapshots.generated.json')
      return JSON.parse(fs.readFileSync(fallback, 'utf8'))
    })
    : fetch(url).then((response) => {
      if (!response.ok) throw new Error(`球队快照下载失败：${response.status}`)
      return response.json()
    })).then((loaded: Content) => {
    if (loaded.version !== PVE_CONTENT_VERSION) throw new Error('PvE 内容版本不匹配，请刷新页面')
    content = loaded
    PVE_CONTENT_HASH = loaded.hash
    touchNodeIdle()
  }).catch((error) => { loading = undefined; throw error })
}

/** 先 await loadPveContent()，然后读同步副本；比赛/测试不能污染共享内容。 */
export function frozenPveTeam(kind: 'legends' | 'peak' | 'cups', id: string): AITeam {
  const team = content?.[kind][id]
  if (!team) throw new Error(content ? `缺少 PvE 内容：${kind}/${id}` : 'PvE 内容尚未加载')
  touchNodeIdle()
  return structuredClone(team)
}
