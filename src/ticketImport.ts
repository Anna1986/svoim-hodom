import { parseTicket, type ParsedTicket } from './ticketParse'

const imageExtensions = /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|tiff?)$/i
const maxImageSide = 2600

function hasText(text: string) {
  return text.replace(/\s/g, '').length >= 20
}

async function newOcr() {
  try {
    const { makeTicketOcr } = await import('./ticketOcr')
    return await makeTicketOcr()
  } catch {
    throw new ImportError('ocr')
  }
}

async function recognize(ocr: Awaited<ReturnType<typeof newOcr>>, canvas: HTMLCanvasElement) {
  try {
    return (await ocr.recognize(canvas)).data.text
  } catch {
    throw new ImportError('ocr')
  }
}

async function imageText(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  try {
    const image = new Image()
    image.src = url
    try {
      await image.decode()
    } catch {
      throw new ImportError('image')
    }
    const scale = Math.min(1, maxImageSide / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new ImportError('image')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)

    const ocr = await newOcr()
    try {
      const text = await recognize(ocr, canvas)
      if (!hasText(text)) throw new ImportError('empty')
      return text
    } finally {
      await ocr.terminate()
    }
  } finally {
    URL.revokeObjectURL(url)
    canvas.width = canvas.height = 0
  }
}

/** Текст из PDF, фотографии, скриншота или письма. */
export async function fileText(file: File): Promise<string> {
  const name = file.name.toLowerCase()
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return pdfText(file)
  if (file.type.startsWith('text/') || /\.(txt|eml|html?)$/.test(name)) {
    const raw = await file.text()
    return /<html|<body|<div|<td/i.test(raw)
      ? (new DOMParser().parseFromString(raw.replace(/<(br|\/p|\/div|\/tr|\/h\d)[^>]*>/gi, '\n$&'), 'text/html').body.textContent ?? '')
      : raw
  }
  if (file.type !== 'image/svg+xml' && (file.type.startsWith('image/') || imageExtensions.test(name))) return imageText(file)
  throw new ImportError('type')
}

export class ImportError extends Error {
  constructor(public kind: 'image' | 'type' | 'empty' | 'broken' | 'ocr') { super(kind) }
}

export const IMPORT_MESSAGES: Record<ImportError['kind'], string> = {
  image: 'Браузер не смог открыть изображение. Попробуйте JPG или PNG.',
  type: 'Такой файл не распознать. Подойдёт PDF, фото или скриншот билета либо брони.',
  empty: 'Не удалось прочитать текст. Попробуйте более чёткий снимок или заполните поля вручную.',
  ocr: 'Не удалось запустить или завершить распознавание. При первой загрузке распознавателя нужен интернет. Можно повторить или заполнить поля вручную.',
  broken: 'Не получилось открыть файл. Возможно, он повреждён или защищён паролем.',
}

async function pdfText(file: File): Promise<string> {
  // legacy-сборка — чтобы работало и на не самых новых iPhone
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  try {
    const doc = await task.promise
    const pages = []
    for (let p = 1; p <= Math.min(doc.numPages, 4); p++) {
      const page = await doc.getPage(p)
      pages.push({ page, text: pdfPageText(await page.getTextContent()) })
    }
    const text = pages.map((p) => p.text).join('\n')
    if (hasText(text)) return text

    const ocr = await newOcr()
    try {
      const recognized: string[] = []
      for (const { page } of pages) {
        const original = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: maxImageSide / Math.max(original.width, original.height) })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        try {
          await page.render({ canvas, viewport }).promise
          recognized.push(await recognize(ocr, canvas))
        } finally {
          canvas.width = canvas.height = 0
          page.cleanup()
        }
      }
      const result = recognized.join('\n')
      if (!hasText(result)) throw new ImportError('empty')
      return result
    } finally {
      await ocr.terminate()
    }
  } catch (error) {
    if (error instanceof ImportError) throw error
    throw new ImportError('broken')
  } finally {
    await task.destroy()
  }
}

function pdfPageText(content: Awaited<ReturnType<import('pdfjs-dist').PDFPageProxy['getTextContent']>>): string {
  // собираем строки по вертикальной координате, внутри строки — слева направо
  const rows: { y: number; parts: { x: number; s: string }[] }[] = []
  for (const it of content.items) {
    if (!('str' in it) || !it.str.trim()) continue
    const x = it.transform[4], y = it.transform[5]
    const h = Math.max(2, (it.height || 8) * 0.5)
    let row = rows.find((r) => Math.abs(r.y - y) <= h)
    if (!row) rows.push((row = { y, parts: [] }))
    row.parts.push({ x, s: it.str })
  }
  rows.sort((a, b) => b.y - a.y)
  return rows.map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(' ')).join('\n')
}

export async function readTicket(file: File): Promise<ParsedTicket> {
  return parseTicket(await fileText(file))
}

/* Передача распознанного файла со страницы «Что добавить?» в форму записи */
let pending: { file: File; parsed: ParsedTicket | null; error: string } | null = null
export function setPendingImport(p: typeof pending) { pending = p }
export function takePendingImport() { const p = pending; pending = null; return p }
