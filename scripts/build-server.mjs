import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'dist-server')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

await build({
  absWorkingDir: root,
  entryPoints: {
    index: 'server/index.ts',
    app: 'server/app.ts',
    'match-worker': 'server/match-worker.ts',
    'training-worker': 'server/training-worker.ts',
  },
  outdir: outDir,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  packages: 'external',
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
})

// SQLite 写入 Worker 是原生 ESM 脚本，按相对 URL 与编译产物同目录存放。
for (const file of ['account-writer.mjs', 'account-parts-sql.mjs']) {
  fs.copyFileSync(path.join(root, 'server', file), path.join(outDir, file))
}
