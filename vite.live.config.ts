import { defineConfig } from 'vite'
import { publicHome } from './vite.config'
import yandex from './vite.yandex.config'

export default defineConfig({
  ...yandex,
  plugins: [publicHome(false),...(yandex.plugins??[]), {
    name:'pin-production-api',
    transformIndexHtml(html) {
      const api=process.env.SH43_GATEWAY
      if(!api||api!=='https://d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net'||!html.includes("connect-src 'self'"))throw Error('Set SH43_GATEWAY')
      return html.replace('noindex, nofollow','index, follow').replace('<head>', '<head><meta name="sh-api" content="'+api+'">')
        .replace("connect-src 'self'", "connect-src 'self' "+api)
    },
  }],
  build: { ...yandex.build, outDir: 'dist-yandex-live' },
  define: { ...yandex.define, __YANDEX_LIVE__: true },
})
