import { createReadStream, readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const ocrLanguages = Object.fromEntries(['eng', 'rus'].map((lang) => [
  `ocr-languages/${lang}.traineddata.gz`,
  `node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`,
]))

function ocrLanguageFiles(): Plugin {
  return {
    name: 'ocr-language-files',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?')[0].slice(1) ?? ''
        if (!Object.hasOwn(ocrLanguages, path)) return next()
        response.setHeader('Content-Type', 'application/gzip')
        createReadStream(ocrLanguages[path])
          .on('error', () => { response.statusCode = 404; response.end() })
          .pipe(response)
      })
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(ocrLanguages)) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(source) })
      }
    },
  }
}

/** Собирает sw.js со списком всех файлов приложения — чтобы оно работало офлайн. */
function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      // OCR downloads its larger assets on first use and the worker then caches them.
      const ocrAsset = /(?:tesseract-core-lstm|^ocr-languages\/)/
      const files = ['./', ...Object.keys(bundle).filter((f) => f !== 'sw.js' && !ocrAsset.test(f)).map((f) => './' + f)]
      const publicFiles = ['icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest'].map((f) => './' + f)
      const version = Date.now().toString(36)
      const source = readFileSync('sw-template.js', 'utf-8')
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify([...files, ...publicFiles]))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

// base: './' — относительные пути, чтобы сайт работал на GitHub Pages по адресу /SUP/
export default defineConfig({
  plugins: [react(), ocrLanguageFiles(), serviceWorker()],
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  base: './',
})
