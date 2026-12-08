#!/usr/bin/env bash
# 小内存机器（2 核 / 4G）上的低占用构建：
# 单核 + 最低 CPU/IO 优先级 + 限制 Node 堆 + systemd cgroup 进程树内存硬上限，编译时游戏服务和 SSH 不会被挤死。
# 用法：npm run build:safe
set -euo pipefail
cd "$(dirname "$0")/.."

export NODE_OPTIONS="${NODE_OPTIONS:-} --max-old-space-size=768"
export UV_THREADPOOL_SIZE=2
export RAYON_NUM_THREADS=1
export GOMAXPROCS=1

MEM_HIGH="${BUILD_MEMORY_HIGH:-900M}"
MEM_MAX="${BUILD_MEMORY_MAX:-1200M}"
SWAP_MAX="${BUILD_SWAP_MAX:-512M}"

RUN=()
if command -v systemd-run >/dev/null 2>&1 && systemd-run --quiet --scope -p "MemoryMax=$MEM_MAX" true >/dev/null 2>&1; then
  RUN+=(systemd-run --quiet --scope -p "MemoryHigh=$MEM_HIGH" -p "MemoryMax=$MEM_MAX" -p "MemorySwapMax=$SWAP_MAX")
fi
RUN+=(nice -n 19)
command -v ionice >/dev/null 2>&1 && RUN+=(ionice -c3)
command -v taskset >/dev/null 2>&1 && RUN+=(taskset -c 0)

echo "== 类型检查（单核、低优先级、内存上限 ${MEM_MAX}）"
"${RUN[@]}" npx tsc --noEmit -p tsconfig.app.json
echo "== 前端打包（单核、低优先级、内存上限 ${MEM_MAX}）"
"${RUN[@]}" npx vite build
echo "== 服务端打包（单核、低优先级、内存上限 ${MEM_MAX}）"
"${RUN[@]}" node scripts/build-server.mjs
echo "== 完成"
