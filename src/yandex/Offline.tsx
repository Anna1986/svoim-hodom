import {useEffect,useState,type FormEvent} from 'react'
import {account,useSyncState} from './sync'
import {db} from '../db'
import {openView,saveView,type View} from './offline-view'

export default function Offline(){
  const {user}=useSyncState()
  const [status,setStatus]=useState('')
  const [busy,setBusy]=useState(false)
  const [view,setView]=useState<View|null>(null)
  useEffect(()=>{
    if(!view)return
    const close=()=>setView(null)
    const timer=setTimeout(close,Math.max(0,view.expires-Date.now()))
    window.addEventListener('storage',close)
    window.addEventListener('online',close)
    document.addEventListener('visibilitychange',close)
    return ()=>{
      clearTimeout(timer)
      window.removeEventListener('storage',close)
      window.removeEventListener('online',close)
      document.removeEventListener('visibilitychange',close)
    }
  },[view])
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    const phrase=String(form.get('phrase'))
    e.currentTarget.reset()
    setStatus('')
    setBusy(true)
    try{
      if(user){
        const token=account.session()?.token
        await saveView(db,user.email,phrase,account.remaining(),()=>!!token&&account.session()?.token===token)
        setStatus('Маршрут сохранён до конца сеанса. После изменений сохраните его заново.')
      }else{
        const unlocked=await openView(String(form.get('email')),phrase)
        if(!document.hidden)setView(unlocked)
      }
    }catch{setStatus(user?'Не удалось сохранить маршрут. Проверьте доступ к памяти устройства.':'Маршрут недоступен. Проверьте почту и фразу или войдите после подключения к сети.')}
    finally{setBusy(false)}
  }
  return <details className="section" onToggle={e=>{if(!e.currentTarget.open)setView(null)}}>
    <summary>Личный маршрут без сети</summary>
    {view?<><p>Сохранённая копия для чтения. Для синхронизации войдите в аккаунт.</p>
      {view.routes.map((r,i)=><div key={i}><h2>{r.title}</h2><p>{r.dates}</p>
        {r.events.map((v,j)=><p key={j}>{v}</p>)}</div>)}
      <button className="btn" onClick={()=>setView(null)}>Закрыть маршрут</button>
    </>:<form className="form" autoComplete="off" onSubmit={submit}>
      <p>{user?'Сохранить на этом устройстве названия и даты личных поездок и событий. Предыдущая копия будет заменена. Используйте отдельную фразу, отличную от пароля.':'Открывается только ранее сохранённый личный маршрут до конца сеанса. Для входа нужна сеть.'}</p>
      {!user&&<label className="field">Почта для маршрута<input name="email" type="email" required/></label>}
      <label className="field">Фраза для маршрута (от 16 символов)<input name="phrase" type="password" autoComplete="new-password" minLength={16} maxLength={256} required/></label>
      <button className="btn" disabled={busy}>{user?'Сохранить маршрут без сети':'Открыть маршрут'}</button>
      {status&&<p role="status">{status}</p>}
    </form>}
  </details>
}
