import { useEffect, useRef, useState } from 'react'
import { isAdmin } from '../admin'
import { useSyncState } from '../sync'
import { ImportError, IMPORT_MESSAGES, isPdf, readTicket, readTicketWithAi } from '../ticketImport'
import type { ParsedTicket } from '../ticketParse'

export type ImportResult = { file: File; parsed: ParsedTicket | null; error: string; ai?: boolean }

export function TicketImport({ onResult, big = false }: { onResult: (r: ImportResult) => void; big?: boolean }) {
  const [busy, setBusy] = useState<'local' | 'ai' | null>(null)
  const [adminId, setAdminId] = useState<string>()
  const userId = useSyncState().user?.id
  const resultHandler = useRef(onResult)
  useEffect(() => { resultHandler.current = onResult }, [onResult])

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    void isAdmin().then((allowed) => {
      if (!cancelled) setAdminId(allowed ? userId : undefined)
    }).catch(() => {
      if (!cancelled) setAdminId(undefined)
    })
    return () => { cancelled = true }
  }, [userId])

  async function pick(picked: File | undefined, mode: 'local' | 'ai') {
    if (!picked) return
    setBusy(mode)
    try {
      // Копируем файл до сброса поля выбора: Safari может потерять его содержимое.
      const file = new File([await picked.arrayBuffer()], picked.name, { type: picked.type })
      let aiError = ''
      if (mode === 'ai') {
        try {
          const parsed = await readTicketWithAi(file)
          if (parsed) return resultHandler.current({ file, parsed, error: '', ai: true })
          aiError = 'ИИ не нашёл реквизитов.'
        } catch (e) {
          aiError = e instanceof Error ? e.message : 'ИИ не смог прочитать файл.'
        }
        if (!isPdf(file)) return resultHandler.current({ file, parsed: null, error: aiError, ai: true })
      }
      try {
        resultHandler.current({ file, parsed: await readTicket(file), error: aiError, ai: mode === 'ai' })
      } catch (e) {
        const localError = IMPORT_MESSAGES[e instanceof ImportError ? e.kind : 'broken']
        resultHandler.current({ file, parsed: null, error: [aiError, localError].filter(Boolean).join(' '), ai: mode === 'ai' })
      }
    } catch {
      resultHandler.current({ file: picked, parsed: null, error: 'Не получилось прочитать файл. Попробуйте выбрать его ещё раз.' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={`ticket-import-options ${big ? 'ticket-import-big' : ''}`}>
      <label className={`ticket-import ${busy ? 'is-busy' : ''}`}>
        <span className="ticket-import-icon">{busy === 'local' ? '⏳' : '📄'}</span>
        <span className="ticket-import-text">
          <b>{busy === 'local' ? 'Читаю файл…' : big ? 'Загрузить билет или бронь' : 'Заполнить из файла билета'}</b>
          <small>PDF из письма — поля заполнятся сами, файл прикрепится к записи</small>
        </span>
        <input type="file" accept="application/pdf,.pdf,image/*,.txt,.eml,.html" hidden disabled={!!busy}
          onChange={(e) => { const f = e.target.files?.[0]; void pick(f, 'local').finally(() => { e.target.value = '' }) }} />
      </label>
      {userId && adminId === userId && (
        <label className={`ticket-import ${busy ? 'is-busy' : ''}`}>
          <span className="ticket-import-icon">{busy === 'ai' ? '⏳' : '✨'}</span>
          <span className="ticket-import-text">
            <b>{busy === 'ai' ? 'Распознаю файл…' : 'Распознать файл с ИИ'}</b>
            <small>PDF до 8 МБ, фото или скриншот. При выборе файл будет обработан в OpenAI.</small>
          </span>
          <input type="file" accept="application/pdf,.pdf,image/*,.heic,.heif,.avif,.tif,.tiff" hidden disabled={!!busy}
            onChange={(e) => { const f = e.target.files?.[0]; void pick(f, 'ai').finally(() => { e.target.value = '' }) }} />
        </label>
      )}
    </div>
  )
}
