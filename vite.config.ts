import crypto from 'node:crypto'
import { defineConfig } from 'vite'

/** 构建时间用本地时区，页脚显示的时间和开发者看到的一致。 */
const pad = (value: number) => String(value).padStart(2, '0')
const builtAt = (() => {
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
})()
const buildToken = `${builtAt}#${crypto.randomBytes(4).toString('hex')}`

export default defineConfig({
  // GitHub Pages / Bilibili Toy 均部署在子路径下，使用相对资源路径。
  base: './',
  assetsInclude: ['**/*.data'],
  plugins: [
    {
      name: 'fm-build-meta',
      config(_config, { command }) {
        return {
          define: {
            __BUILD_TOKEN__: JSON.stringify(command === 'build' ? buildToken : 'dev'),
          },
        }
      },
      transformIndexHtml(html, ctx) {
        if (ctx.server) return html
        return html.replace('</head>', `    <meta name="fm-build" content="${buildToken}" />\n  </head>`)
      },
    },
  ],
  // Avoid a dev-server reload when the first user opens the lazy 3D activity.
  optimizeDeps: { include: ['three', 'three/addons/loaders/GLTFLoader.js', 'three/addons/utils/BufferGeometryUtils.js'] },
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
    },
  },
  // 页脚显示构建时间，用来判断浏览器拿到的是不是最新那版。
  define: {
    __BUILD_ID__: JSON.stringify(builtAt),
  },
})
