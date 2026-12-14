import { useEffect, useRef, useState } from 'react'

/** A local, explicit text export. Does not call the access-link API or send analytics. */
export function DayProgramSheet({text,onClose}:{text:string;onClose:()=>void}) {
  const panel=useRef<HTMLDivElement>(null),close=useRef<HTMLButtonElement>(null),preview=useRef<HTMLTextAreaElement>(null)
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null
    close.current?.focus()
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape')onClose()
      if(e.key==='Tab'){
        const focusable=panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),textarea')
        if(!focusable?.length)return
        const first=focusable[0],last=focusable[focusable.length-1]
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
      }
    }
    document.addEventListener('keydown',key)
    return()=>{document.removeEventListener('keydown',key);previous?.focus()}
  },[onClose])
  async function copy(){
    try {await navigator.clipboard.writeText(text);setMessage('Программа скопирована. Вставьте её в выбранное сообщение.')}
    catch {preview.current?.focus();preview.current?.select();setMessage('Автоматическое копирование недоступно. Текст выделен — скопируйте его вручную.')}
  }
  async function share(){
    setBusy(true);setMessage('')
    try {await navigator.share({text})}
    catch(e){if(!(e instanceof DOMException&&e.name==='AbortError'))setMessage('Меню отправки недоступно. Скопируйте программу или выделите текст вручную.')}
    finally {setBusy(false)}
  }
  return <div className="sheet-backdrop" onClick={onClose}><div className="sheet day-program-sheet" ref={panel} role="dialog" aria-modal="true" aria-labelledby="day-program-title" aria-describedby="day-program-description" onClick={e=>e.stopPropagation()}>
    <div className="sheet-head"><h2 id="day-program-title">Поделиться программой дня</h2><button className="icon-btn" ref={close} onClick={onClose} aria-label="Закрыть программу дня">✕</button></div>
    <p id="day-program-description" className="muted small">Только дата, время и типы событий. Названия, адреса, имена, номера бронирований, файлы и ссылки исключены. Доступ к путешествию не предоставляется.</p>
    <label className="day-program-preview"><span>Предварительный просмотр</span><textarea ref={preview} readOnly value={text} rows={10}/></label>
    <p className="muted small">Проверьте расписание перед отправкой. Время указано как в плане; часовой пояс не меняется.</p>
    <div className="day-actions">{typeof navigator.share==='function'&&<button className="btn btn-primary" onClick={()=>void share()} disabled={busy}>{busy?'Открываем меню…':'Отправить текст'}</button>}<button className="btn btn-soft" onClick={()=>void copy()}>Скопировать текст</button></div>
    {message&&<p role="status" className="small">{message}</p>}
  </div></div>
}
