import { createWorker, OEM } from 'tesseract.js'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'
const assetUrl = (path: string) => new URL(path, document.baseURI).href

export async function makeTicketOcr() {
  // importScripts inside a dedicated worker may bypass the page's service worker.
  // Warm the same-origin core through the page so it joins the offline asset cache.
  const coreUrl = assetUrl(corePath)
  const response = await fetch(coreUrl)
  if (!response.ok) throw new Error('OCR core unavailable')
  await response.arrayBuffer()
  return new Promise<Awaited<ReturnType<typeof createWorker>>>((resolve, reject) => {
    void createWorker('eng+rus', OEM.LSTM_ONLY, {
      workerPath: assetUrl(workerPath),
      corePath: coreUrl,
      langPath: assetUrl('./ocr-languages/'),
      workerBlobURL: false,
      cacheMethod: 'none',
      // Initialization errors after the core loads can reach this callback first.
      errorHandler: reject,
    }).then(resolve, reject)
  })
}
