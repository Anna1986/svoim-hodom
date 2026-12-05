import { supabase } from './supabase'
import { parseTicket, type ParsedTicket } from './ticketParse'

export function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

/** Текст из файла билета: PDF (с текстовым слоем), текст или письмо. */
export async function fileText(file: File): Promise<string> {
  const name = file.name.toLowerCase()
  if (isPdf(file)) return pdfText(file)
  if (file.type.startsWith('text/') || /\.(txt|eml|html?)$/.test(name)) {
    const raw = await file.text()
    return /<html|<body|<div|<td/i.test(raw)
      ? (new DOMParser().parseFromString(raw.replace(/<(br|\/p|\/div|\/tr|\/h\d)[^>]*>/gi, '\n$&'), 'text/html').body.textContent ?? '')
      : raw
  }
  if (file.type.startsWith('image/')) throw new ImportError('image')
  throw new ImportError('type')
}

export class ImportError extends Error {
  constructor(public kind: 'image' | 'type' | 'empty' | 'broken') { super(kind) }
}

export const IMPORT_MESSAGES: Record<ImportError['kind'], string> = {
  image: 'Фото и скриншоты пока не распознаём — только PDF из письма. Файл прикреплён, поля заполните вручную.',
  type: 'Такой файл не распознать. Подойдёт PDF билета или брони.',
  empty: 'В PDF нет текста — похоже, это скан или фото. Файл прикреплён, поля заполните вручную.',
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
  let doc
  try {
    doc = await task.promise
  } catch {
    throw new ImportError('broken')
  }
  const pages: string[] = []
  for (let p = 1; p <= Math.min(doc.numPages, 4); p++) {
    const page = await doc.getPage(p)
    const content = await page.getTextContent()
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
    pages.push(rows.map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(' ')).join('\n'))
  }
  void task.destroy()
  const text = pages.join('\n')
  if (text.replace(/\s/g, '').length < 20) throw new ImportError('empty')
  return text
}

export async function readTicket(file: File): Promise<ParsedTicket> {
  return parseTicket(await fileText(file))
}

/* Передача распознанного файла со страницы «Что добавить?» в форму записи */
let pending: { file: File; parsed: ParsedTicket | null; error: string } | null = null
export function setPendingImport(p: typeof pending) { pending = p }
export function takePendingImport() { const p = pending; pending = null; return p }

const maxUploadBytes = 8 * 1024 * 1024
const photoMimeTypes: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', gif: 'image/gif',
  bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
}

async function photoForAi(file: File): Promise<Blob> {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  const type = photoMimeTypes[extension] ?? file.type
  if (!type.startsWith('image/') || type === 'image/svg+xml') {
    throw new Error('Для ИИ-распознавания выберите PDF, фото или скриншот.')
  }
  if (file.size > 32 * 1024 * 1024) throw new Error('Фото больше 32 МБ. Уменьшите его и выберите снова.')
  const source = file.type === type ? file : file.slice(0, file.size, type)
  const url = URL.createObjectURL(source)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('empty image')

    // Передаём снимок без метаданных исходного файла и сохраняем исходник как вложение.
    const scale = Math.min(1, 3200 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    try {
      const context = canvas.getContext('2d')
      if (!context) throw new Error('canvas unavailable')
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const photo = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.94))
      if (photo?.type !== 'image/jpeg' || photo.size > maxUploadBytes) throw new Error('invalid JPEG')
      return photo
    } finally {
      canvas.width = canvas.height = 0
    }
  } catch {
    throw new Error('Браузер не смог открыть это фото. Сохраните его как JPG или PNG и попробуйте снова.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function readTicketWithAi(file: File): Promise<ParsedTicket | null> {
  const upload = isPdf(file) ? file : await photoForAi(file)
  if (upload.size > maxUploadBytes) throw new Error('ИИ распознаёт PDF размером до 8 МБ.')
  const { data, error } = await supabase.functions.invoke<{ parsed: ParsedTicket | null }>('recognize-ticket', {
    body: upload,
    headers: { 'Content-Type': isPdf(file) ? 'application/pdf' : upload.type },
  })
  if (error || !data) {
    const code = error?.context instanceof Response ? (await error.context.json().catch(() => null))?.error : null
    if (code === 'unconfigured') throw new Error('ИИ-распознавание ожидает подключения OpenAI.')
    throw new Error('ИИ не смог прочитать файл.')
  }
  return data.parsed
}
