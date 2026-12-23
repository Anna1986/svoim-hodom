import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { ocrLanguageFiles, serviceWorker } from './vite.config'

// Separate entry and dependency graph. The production config has no provider toggle.
const timestamp = process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH)*1000 : Date.now()
const modules = {
  sync: 'sync.ts', members: 'members.ts', explore: 'explore.ts', backup: 'backup.ts',
  analytics: 'disabled.tsx', admin: 'disabled.tsx', eventMembers: 'disabled.tsx',
  'components/Analytics': 'disabled.tsx', 'components/Support': 'disabled.tsx',
  'components/EventMembersSheet': 'disabled.tsx', 'components/InvitedEvents': 'disabled.tsx',
  'components/PlanningHelp': 'disabled.tsx', 'pages/PlanningForm': 'disabled.tsx',
  'pages/PlanningOrders': 'disabled.tsx', 'pages/Admin': 'disabled.tsx',
  'pages/EventJoin': 'disabled.tsx', 'pages/GuestEvent': 'disabled.tsx',
  'pages/ResetPassword': 'password.tsx',
}
export default defineConfig({
  base: '/',
  build: { rolldownOptions: { output: { minify: { compress: { dropConsole: true } } } }, outDir: 'dist-yandex' },
  define: { __YANDEX_TEST__: true, __BUILD_TIME__: JSON.stringify(new Date(timestamp).toISOString()) },
  resolve: { alias: Object.entries(modules).map(([key, file]) => ({
    find: new RegExp('^\\.{1,2}/' + key + '$'), replacement: resolve('src/yandex', file),
  })) },
  plugins: [react(), ocrLanguageFiles(), serviceWorker(timestamp), {
    name: 'isolated-yandex-client',
    transformIndexHtml: { order: 'pre', handler(html) {
      return html.replace('/src/main.tsx', '/src/yandex/main.tsx')
        .replace('<script src="./consent-bootstrap.js"></script>', `<meta name="referrer" content="no-referrer">
          <meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' data: blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'">`)
        .replace('index, follow','noindex, nofollow')
        .replaceAll('href="./','href="/')
        .replace(/<script>[\s\S]*?<\/script>/g,'')
    } },
    generateBundle() {
      for (const id of this.getModuleIds()) {
        if (/supabase|src\/(analytics|admin|eventMembers|planning|sync)\.ts/i.test(id))
          this.error('Unexpected dependency in test build: ' + id)
      }
    },
  }],
})
