import { useState, type FormEvent } from 'react'
import { forgetView } from './offline-view'
import { account, message, signIn, useSyncState } from './sync'

const pages=location.pathname==='/' && location.hash.startsWith('#/account/confirm?')
let token = pages?new URLSearchParams(location.hash.split('?')[1]).get('token'):
  location.pathname==='/account/confirm'?new URLSearchParams(location.hash.slice(1)).get('token'):null
if (pages || location.pathname==='/account/confirm') history.replaceState(null,'',pages?'/#/settings':'/#/trips')

export default function Password() {
  const {user,error}=useSyncState()
  const [mode,setMode]=useState(token?'confirm':user?'recover':'login')
  const [email,setEmail]=useState(user?.email??'')
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [problem,setProblem]=useState('')
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form=e.currentTarget
    const password=String(new FormData(form).get('password')??'')
    setBusy(true);setProblem('');setNotice('')
    try {
      if(mode==='login') setProblem(await signIn(email.trim(),password))
      else if(mode==='confirm' && token){
        await account.confirm(email.trim(),token,password)
        forgetView()
        token=null
        form.reset()
        setMode('login')
        setNotice('Пароль сохранён. Войдите в кабинет.')
      } else {
        if(mode==='signup') await account.signup(email.trim())
        else await account.recover(email.trim())
        setNotice('Если адрес подходит, ссылка придёт на почту. Она действует 15 минут.')
      }
    } catch(e){
      setProblem((e as {status?:number}).status===401?'Ссылка недействительна или уже использована.':message(e))
    } finally {setBusy(false)}
  }
  return <section className="section" id="account">
    <h1>{mode==='confirm'?'Новый пароль':mode==='recover'?'Восстановление пароля':mode==='signup'?'Регистрация':'Вход в личный кабинет'}</h1>
    <p className="muted">Тестовый стенд Яндекс Облака. Используйте только вымышленные данные и отдельный пароль. После перезагрузки потребуется вход.</p>
    {error && !user && <p role="alert" className="error">{error}</p>}
    <form key={mode} className="form" onSubmit={submit}>
      <label className="field"><span>Почта</span><input type="email" required autoComplete="email" readOnly={!!user} value={email} onChange={e=>setEmail(e.target.value)}/></label>
      {(mode==='login'||mode==='confirm')&&<label className="field"><span>Пароль{mode==='confirm'?' (от 12 символов)':''}</span>
        <input name="password" required type="password" minLength={mode==='confirm'?12:1} maxLength={256} autoComplete={mode==='confirm'?'new-password':'current-password'}/></label>}
      {problem&&<p className="error" role="alert">{problem}</p>}
      {notice&&<p className="notice" role="status">{notice}</p>}
      <div className="form-actions">
        <button className="btn btn-primary" disabled={busy}>{busy?'Подождите…':mode==='login'?'Войти':mode==='confirm'?'Сохранить пароль':'Прислать ссылку'}</button>
        {!user && ['login','signup','recover'].filter(v=>v!==mode).map(v=><button key={v} type="button" className="btn" disabled={busy} onClick={()=>{setMode(v);setNotice('');setProblem('')}}>
          {v==='login'?'Ко входу':v==='signup'?'Регистрация':'Забыли пароль?'}</button>)}
      </div>
    </form>
  </section>
}
