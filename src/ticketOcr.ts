import { createWorker, OEM } from 'tesseract.js'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'
const assetUrl = (path: string) => new URL(path, document.baseURI).href

export function makeTicketOcr() {
  return new Promise<Awaited<ReturnType<typeof createWorker>>>((resolve, reject) => {
    void createWorker('eng+rus', OEM.LSTM_ONLY, {
      workerPath: assetUrl(workerPath),
      corePath: assetUrl(corePath),
      langPath: assetUrl('./ocr-languages/'),
      workerBlobURL: false,
      cacheMethod: 'none',
      // Initialization errors after the core loads can reach this callback first.
      errorHandler: reject,
    }).then(resolve, reject)
  })
}
