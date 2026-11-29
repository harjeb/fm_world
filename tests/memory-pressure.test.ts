import { describe, expect, it } from 'vitest'
import { memoryPressureRssLimitMb } from '../server/state-sync.ts'

describe('内存压力 RSS 阈值', () => {
  it('小机器不会因为固定 768MB 上限长期降级 SSE 增量', () => {
    expect(memoryPressureRssLimitMb(1941)).toBe(1068)
    expect(memoryPressureRssLimitMb(1024)).toBe(563)
    expect(memoryPressureRssLimitMb(512)).toBe(384)
    expect(memoryPressureRssLimitMb(8192)).toBe(1200)
  })
})
