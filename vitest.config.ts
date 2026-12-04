import os from 'node:os'
import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

// 测试产生的大量临时数据库和模拟文件直接落盘到 /var/tmp，避免受限于 971MB tmpfs 内存盘
process.env.TMPDIR = process.env.TMPDIR || '/var/tmp'

// 默认并发不超过可用逻辑 CPU 的一半（单核/双核环境为 1），避免跑测试挤爆机器 CPU；
// 需要更高并发时可通过环境变量 VITEST_MAX_WORKERS 覆盖。
const halfCpus = Math.max(1, Math.floor(os.cpus().length / 2))
const envWorkers = Number(process.env.VITEST_MAX_WORKERS)
const maxWorkers = Number.isInteger(envWorkers) && envWorkers > 0 ? envWorkers : halfCpus

/**
 * 测试配置。构建用的 vite.config.ts 不动，这里只补测试需要的部分。
 *
 * 引擎、赛季、培养的测试要跑整场 / 整赛季的模拟，单个测试要几秒到几十秒（v3 一场约 0.3 秒，批量测试一次跑几十到上百场），
 * 默认的 5 秒在并行跑几十个测试文件时必然误报超时，并行时每个测试还会慢 2 倍以上。120 秒仍然能抓住真正卡死的测试。
 * 个别测试自己声明了更长的超时，以它为准。
 */
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      maxWorkers,
      testTimeout: 120_000,
      hookTimeout: 120_000,
    },
  }),
)
