import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { previewShare,confirmShare,listShares,legacyCount,revokeShare,sendPublicProgram,shareUrl,type Preview,type ShareLink } from '../share'
import { useSyncState } from '../sync'
import { PublicProgram } from './PublicProgram'
function stamp(s:string){return new Date(s).toLocaleString('ru-RU')}
export function ShareSheet({tripId,onClose,onInvite}:{tripId:string;title?:string;onClose:()=>void;onInvite?:()=>void}) {
 const sync=useSyncState(), lock=useRef(false), dialog=useRef<HTMLDivElement>(null), initial=useRef<HTMLElement|null>(null)
 const [preview,setPreview]=useState<Preview|null>(null),[links,setLinks]=useState<ShareLink[]>([]),[legacy,setLegacy]=useState(0)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[confirming,setConfirming]=useState<string|null>(null)
 useEffect(()=>{initial.current=document.activeElement as HTMLElement;dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();return()=>initial.current?.focus()},[])
 useEffect(()=>{let active=true;if(sync.user){legacyCount(tripId).then(n=>{if(active)setLegacy(n)}).catch(()=>{});listShares(tripId).then(l=>{if(active)setLinks(l)}).catch(()=>{})}return()=>{active=false}},[tripId,sync.user?.id])
 async function run(work:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError('');setMessage('');try{await work()}catch{setError(navigator.onLine?'Не получилось выполнить действие. Проверьте программу заново.':'Нужен интернет.')}finally{lock.current=false;setBusy(false)}}
 return <div className="sheet-backdrop" onClick={onClose}><div className="sheet" ref={dialog} onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Поделиться программой" onKeyDown={e=>{
  if(e.key==='Escape')onClose()
  if(e.key==='Tab'){const all=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input')??[]);const first=all[0],last=all.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}
 }}>
 <div className="sheet-head"><h2>Поделиться программой</h2><button className="icon-btn" onClick={onClose} aria-label="Закрыть">✕</button></div>
 <p>Получатель без регистрации увидит только даты, время и стандартные типы событий. Билеты, документы, имена, места и реквизиты не передаются.</p>
 <p className="muted small">Ссылка действует 7 дней (168 часов). Изменение программы потребует нового подтверждения. Не отправляйте расписание людям, которым не доверяете.</p>
 {onInvite&&<button className="btn" onClick={()=>{onClose();onInvite()}}>Пригласить попутчика</button>}
 {!sync.user?<p>Для отправки войдите в профиль. <Link to="/settings" onClick={onClose}>Войти</Link></p>:<>
 {!preview?<button className="btn btn-primary" disabled={busy} onClick={()=>run(async()=>{setPreview(await previewShare(tripId))})}>{busy?'Подготавливаю…':'Посмотреть программу перед отправкой'}</button>:<>
 <PublicProgram dto={preview.dto}/><p className="muted small">Подтвердите до {stamp(preview.expiresAt)}. Проверьте даты и время.</p>
 <div className="form-actions"><button className="btn btn-primary" disabled={busy} onClick={()=>run(async()=>{const l=await confirmShare(tripId,preview.receipt);setPreview(null);setLinks(old=>[l,...old.filter(x=>x.id!==l.id)]);setMessage(`Ссылка создана. Действует до ${stamp(l.expiresAt)}. Выберите «Отправить» или «Копировать».`)})}>{busy?'Создаю…':'Подтверждаю программу — создать ссылку'}</button><button className="btn" disabled={busy} onClick={()=>setPreview(null)}>Отмена</button></div>
 </>}
 {legacy>0&&<p className="notice">Ранее созданные ссылки ({legacy}) недействительны. Создайте новую после предпросмотра.</p>}
 {!!links.length&&<section className="share-list"><h3>Ссылки на программу</h3>{links.map(l=><div className="share-link" key={l.id}><div>{l.invalid?'Недействительна':`До ${stamp(l.expiresAt)}`}</div>{!l.invalid&&l.token&&<div className="share-link-actions"><button className="link-btn" onClick={()=>run(async()=>{const r=await sendPublicProgram(l.token!);if(r==='copied')setMessage('Ссылка скопирована.')})}>Отправить</button><button className="link-btn" onClick={()=>run(async()=>{await navigator.clipboard.writeText(shareUrl(l.token!));setMessage('Ссылка скопирована.')})}>Копировать</button><button className="link-btn danger" onClick={()=>{if(confirming!==l.id){setConfirming(l.id);return}run(async()=>{await revokeShare(tripId,l.id);setLinks(old=>old.map(x=>x.id===l.id?{...x,invalid:true,token:null}:x));setConfirming(null)})}}>{confirming===l.id?'Точно отозвать?':'Отозвать'}</button></div>}</div>)}</section>}
 </>}
 {message&&<p className="notice" role="status">{message}</p>}{error&&<p className="error" role="alert">{error}</p>}
 </div></div>
}
