import { defineConfig } from 'vite'
import yandex from './vite.yandex.config'

export default defineConfig({
  ...yandex,
  plugins: [...(yandex.plugins??[]), {
    name:'pin-production-api',
    transformIndexHtml(html) {
      const api=process.env.SH43_GATEWAY
      if(!api||!/^https:\/\/[a-z0-9-]+\.apigw\.yandexcloud\.net$/.test(api)||!html.includes("connect-src 'self'"))throw Error('Set SH43_GATEWAY')
      return html.replace('<head>', '<head><meta name="sh-api" content="'+api+'">')
        .replace("connect-src 'self'", "connect-src 'self' "+api)
    },
  }],
  build: { ...yandex.build, outDir: 'dist-yandex-live' },
  define: { ...yandex.define, __YANDEX_LIVE__: true },
})
