import { defineConfig } from 'vite'
import yandex from './vite.yandex.config'

export default defineConfig({
  ...yandex,
  build: { ...yandex.build, outDir: 'dist-yandex-live' },
  define: { ...yandex.define, __YANDEX_LIVE__: true },
})
