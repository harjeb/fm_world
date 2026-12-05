#!/usr/bin/env node
/**
 * 按测试耗时与外部依赖自动分层执行 Vitest：
 * - fast：纯单测与 UI 渲染测试（无真服务器、无重物理仿真）
 * - sim：比赛物理引擎 / 平衡性 / 战术仿真测试
 * - server：起真 HTTP / SQLite 的联机集成测试
 *
 * 用法：node scripts/test-tier.mjs <fast|sim|server> [vitest 额外参数...]
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const tier = process.argv[2]
if (tier !== 'fast' && tier !== 'sim' && tier !== 'server') {
  console.error('用法：node scripts/test-tier.mjs <fast|sim|server> [vitest 参数...]')
  process.exit(2)
}

const testDir = path.resolve('tests')
const allFiles = fs.readdirSync(testDir).filter((f) => f.endsWith('.test.ts')).sort()

const buckets = { fast: [], sim: [], server: [] }
for (const file of allFiles) {
  const full = path.join(testDir, file)
  const content = fs.readFileSync(full, 'utf8')
  const rel = `tests/${file}`
  if (/createAppServer|server\/app|node:sqlite/.test(content)) {
    buckets.server.push(rel)
  } else if (
    /PesEngine|PesGame|computeMatchJob|new MatchEngine|simulateSeason|advanceSeason|runSeason|advanceWorld/.test(content)
    || /balance|free-kicks|extra-time|tactical-plan|match-shouts|live-trace|season-cup|legend-cup|postseason|next-season|multi-zone/.test(file)
  ) {
    buckets.sim.push(rel)
  } else {
    buckets.fast.push(rel)
  }
}

const selected = buckets[tier]
const extraArgs = process.argv.slice(3)
console.log(`[test:${tier}] 共 ${selected.length} / ${allFiles.length} 个测试文件`)

const vitestBin = path.resolve('node_modules/.bin/vitest')
const res = spawnSync(vitestBin, ['run', ...extraArgs, ...selected], { stdio: 'inherit' })
process.exit(res.status ?? 1)
