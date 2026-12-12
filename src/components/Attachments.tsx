import { CabinetIcon } from './CabinetIcon'
import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { addAttachments, db, type Attachment, type OwnerType } from '../db'
import { formatSize } from '../format'

function useObjectUrl(blob: Blob | undefined, mime?: string): { url: string; error: string } {
  const [state, setState] = useState({ url: '', error: '' })
  useEffect(() => {
    let cancelled = false
    let url = ''
    setState({ url: '', error: '' })
    void (async () => {
      try {
        if (!(blob instanceof Blob) || !blob.size) throw new Error('unavailable')
        const body = await blob.arrayBuffer()
        if (!body.byteLength) throw new Error('empty')
        if (cancelled) return
        url = URL.createObjectURL(new Blob([body], { type: mime || blob.type || 'application/octet-stream' }))
        setState({ url, error: '' })
      } catch {
        if (!cancelled) setState({ url: '', error: 'Файл недоступен на этом устройстве. Подключитесь к интернету для синхронизации или откройте запись.' })
      }
    })()
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url) }
  }, [blob, mime])
  return state
}

/** Same local Blob/native PDF/image opening as the attachment list; no network needed. */
export function LocalAttachmentLink({ a, className = '', children }: { a: Attachment; className?: string; children: React.ReactNode }) {
  const { url, error } = useObjectUrl(a.blob, a.mime)
  return <>
    <a className={className} href={url || undefined} target="_blank" rel="noopener" aria-disabled={!url} onClick={(e) => { if (!url) e.preventDefault() }}>{children}</a>
    {error && <p className="error small" role="alert">{error}</p>}
    {!url && !error && <span className="muted small" role="status">Готовим файл…</span>}
  </>
}

function fileIcon(mime:string) {
  return <CabinetIcon name={mime.startsWith('image/')?'photo':'file-text'} size={24}/>
}

function canShareFiles(): boolean {
  try {
    return typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [new File([''], 'x.txt', { type: 'text/plain' })] })
  } catch {
    return false
  }
}

function Tile({ a, readOnly }: { a: Attachment; readOnly: boolean }) {
  const { url, error } = useObjectUrl(a.blob, a.mime)
  const isImage = a.mime.startsWith('image/')

  async function share() {
    try {
      await navigator.share({ files: [new File([a.blob], a.name, { type: a.mime })], title: a.name })
    } catch {
      /* пользователь закрыл окно */
    }
  }

  async function remove() {
    if (window.confirm(`Удалить файл «${a.name}»?`)) await db.attachments.delete(a.id)
  }

  return (
    <li className="att">
      <a href={url || undefined} target="_blank" rel="noopener" className="att-preview" title="Открыть">
        {isImage ? <img src={url} alt={a.name} /> : <span className="att-icon">{fileIcon(a.mime)}</span>}
      </a>
      <div className="att-info">
        <a href={url || undefined} target="_blank" rel="noopener" className="att-name">{a.name}</a>
        <span className="att-size">{formatSize(a.size)}</span>
        {error && <span className="error small" role="alert">{error}</span>}
      </div>
      <div className="att-actions">
        {canShareFiles() && <button type="button" className="icon-btn" onClick={share} aria-label="Поделиться или сохранить"><CabinetIcon name="share" size={20}/></button>}
        <a className="icon-btn" href={url || undefined} download={a.name} aria-label="Скачать"><CabinetIcon name="download" size={20}/></a>
        {!readOnly && <button type="button" className="icon-btn icon-danger" onClick={remove} aria-label="Удалить"><CabinetIcon name="trash" size={20}/></button>}
      </div>
    </li>
  )
}

/** Файлы, уже сохранённые у записи поездки. */
export function Attachments({ ownerType, ownerId, readOnly = false }: { ownerType: OwnerType; ownerId: string; readOnly?: boolean }) {
  const list = useLiveQuery(() => db.attachments.where('ownerId').equals(ownerId).sortBy('createdAt'), [ownerId])
  const [busy, setBusy] = useState(false)

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target
    const files = [...(input.files ?? [])]
    if (!files.length) return
    setBusy(true)
    try {
      await addAttachments(ownerType, ownerId, files)
    } finally {
      input.value = ''
      setBusy(false)
    }
  }

  return (
    <section className="section">
      <h2>Файлы {list && list.length > 0 && <span className="muted-inline">· {list.length}</span>}</h2>
      {list && list.length > 0 ? (
        <ul className="att-list">{list.map((a) => <Tile key={a.id} a={a} readOnly={readOnly} />)}</ul>
      ) : (
        <p className="muted">{readOnly ? 'Файлов нет.' : 'Прикрепите билет, бронь, ваучер или файл события.'}</p>
      )}
      {!readOnly && (
        <label className={`btn btn-soft att-add ${busy ? 'disabled' : ''}`}>
          <input type="file" multiple hidden onChange={onPick} disabled={busy} />
          {busy ? 'Сохраняю…' : 'Прикрепить файл'}
        </label>
      )}
    </section>
  )
}

/** Выбор файлов в форме до сохранения записи. */
export function PendingFiles({ files, onChange }: { files: File[]; onChange: (f: File[]) => void }) {
  return (
    <div className="field">
      <span>Файлы</span>
      {files.length > 0 && (
        <ul className="pending">
          {files.map((f, i) => (
            <li key={i}>
              <span>{fileIcon(f.type)} {f.name}</span>
              <button type="button" className="icon-btn icon-danger" onClick={() => onChange(files.filter((_, j) => j !== i))} aria-label="Убрать"><CabinetIcon name="trash" size={20}/></button>
            </li>
          ))}
        </ul>
      )}
      <label className="btn btn-soft att-add">
        <input
          type="file"
          multiple
          hidden
          onChange={async (e) => {
            const input = e.target
            // копируем в память до сброса поля — иначе Safari может потерять содержимое
            const picked = await Promise.all([...(input.files ?? [])].map(async (f) => new File([await f.arrayBuffer()], f.name, { type: f.type })))
            input.value = ''
            onChange([...files, ...picked])
          }}
        />
        Прикрепить файл
      </label>
    </div>
  )
}
