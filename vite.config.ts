import destinationPhotos from './src/destinationPhotos.json' with { type: 'json' }
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PublicHome } from './src/components/PublicHome'
import { createReadStream, readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import analyticsPolicy from './src/analyticsPolicy.json' with { type: 'json' }

const ocrLanguages = Object.fromEntries(['eng', 'rus'].map((lang) => [
  `ocr-languages/${lang}.traineddata.gz`,
  `node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`,
]))

export function ocrLanguageFiles(): Plugin {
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

/** Static HTML bridge has no app imports or access to the parent document. */
function analyticsFrame(): Plugin {
  const html = () => readFileSync('src/analytics-frame.html', 'utf-8').replace('__ANALYTICS_POLICY__', () => JSON.stringify(analyticsPolicy).replace(/</g, '\\u003c'))
  return {
    name: 'isolated-analytics-frame',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] !== '/analytics-frame.html') return next()
        response.setHeader('Content-Type', 'text/html; charset=utf-8')
        response.setHeader('Referrer-Policy', 'no-referrer')
        response.end(html())
      })
    },
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'analytics-frame.html', source: html() }) },
  }
}

/** Build only the deterministic public guest page; keep the existing HashRouter application. */
export function publicHome(analytics=true): Plugin {
  return {
    name: 'public-home-prerender',
    transformIndexHtml(html) {
      return html.replace('<div id="root"></div>', () => '<div id="root">' + renderToStaticMarkup(createElement(PublicHome,{analytics, prerender:true})) + '</div>')
    },
  }
}

/** Собирает sw.js со списком всех файлов приложения — чтобы оно работало офлайн. */
export function serviceWorker(timestamp?: number): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      // OCR downloads its larger assets on first use and the worker then caches them.
      const ocrAsset = /(?:tesseract-core-lstm|^ocr-languages\/)/
      const files = ['./', ...Object.keys(bundle).filter((f) => f !== 'sw.js' && !ocrAsset.test(f)).map((f) => './' + f)]
      const publicFiles = ['consent-bootstrap.js', 'icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest', 'images/shanghai-pencil.webp', 'images/lisbon-alfama-pencil.jpg', 'images/lisbon-alfama.jpg', 'images/ATTRIBUTION.txt', 'fonts/OFL.txt', 'images/destinations/ATTRIBUTION.txt', 'licenses/tabler-icons.txt', ...destinationPhotos.map(p=>p.path)].map((f) => './' + f)
      const version = (timestamp ?? Date.now()).toString(36)
      const source = readFileSync('sw-template.js', 'utf-8')
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify([...files, ...publicFiles]))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

// base: './' — относительные пути, чтобы сайт работал на GitHub Pages по адресу /SUP/
export default defineConfig({
  plugins: [publicHome(), react(), ocrLanguageFiles(), analyticsFrame(), serviceWorker()],
  define: { __YANDEX_TEST__: false, __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  base: './',
})
