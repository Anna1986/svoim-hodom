import { useState, type FormEvent } from 'react'
import { forgetView } from './offline-view'
import { restore, forget } from './session'
import { account, message, signIn, useSyncState } from './sync'

const live=typeof __YANDEX_LIVE__!=='undefined'&&__YANDEX_LIVE__
const pages=location.pathname==='/' && location.hash.startsWith('#/account/confirm?')
let token = pages?new URLSearchParams(location.hash.split('?')[1]).get('token'):
  location.pathname==='/account/confirm'?new URLSearchParams(location.hash.slice(1)).get('token'):null
const resetLink = pages && new URLSearchParams(location.hash.split('?')[1]).get('reset') === '1'
if (pages || location.pathname==='/account/confirm') history.replaceState(null,'',pages?'/#/settings':'/#/trips')

export default function Password() {
  const {user,error,ready}=useSyncState()
  const [mode,setMode]=useState(token?'confirm':user||(live&&new URLSearchParams(location.hash.split('?')[1]).get('forgot'))?'recover':'login')
  const [email,setEmail]=useState(user?.email??'')
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [problem,setProblem]=useState('')
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if(!ready||busy)return
    const form=e.currentTarget
    const password=String(new FormData(form).get('password')??'')
    setBusy(true);setProblem('');setNotice('')
    try {
      if(mode==='login') setProblem(await signIn(email.trim(),password))
      else if(mode==='confirm' && token){
        if(live&&password!==new FormData(form).get('repeat')){
          setProblem('Пароли не совпадают')
          return
        }
        const previous=live?await restore().catch(()=>null):null
        const matches=await account.confirm(resetLink?undefined:email.trim(),token,password,previous?.value.uid)
        if(previous && (resetLink?matches:previous.value.email.toLowerCase()===email.trim().toLowerCase()))await forget(previous.id).catch(()=>{})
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
  function switchMode(next:string){
    if(mode==='confirm')token=null
    setMode(next)
    setProblem('')
    setNotice('')
  }
  return <section className="section" id="account">
    {live ? <>
      <h2>{mode==='confirm'?'Новый пароль':mode==='recover'?'Восстановление пароля':'Вход в личный кабинет'}</h2>
      {(mode==='login'||mode==='signup')&&<>
        <p className="muted">Войдите, чтобы на телефоне и компьютере были одни и те же поездки, события и файлы. Вход сохраняется до 30 дней на этом устройстве. На чужом устройстве выйдите из кабинета после работы.</p>
        <div className="tabs tabs-small">
          <button className={mode==='login'?'tab tab-active':'tab'} disabled={busy} onClick={()=>switchMode('login')}>Вход</button>
          <button className={mode==='signup'?'tab tab-active':'tab'} disabled={busy} onClick={()=>switchMode('signup')}>Регистрация</button>
        </div>
        <p className="muted small">{mode==='login'?'Уже были с нами? При первом входе после переноса нажмите «Забыли пароль?» и задайте новый пароль.':'Пришлём ссылку для подтверждения почты и создания пароля. Имя можно указать после входа.'}</p>
      </>}
    </> : <>
    <h1>{mode==='confirm'?'Новый пароль':mode==='recover'?'Восстановление пароля':mode==='signup'?'Регистрация':'Вход в личный кабинет'}</h1>
    <p className="muted">Тестовый стенд Яндекс Облака. Используйте только вымышленные данные и отдельный пароль. После перезагрузки потребуется вход.</p>
    </>}
    {error && !user && <p role="alert" className="error">{error}</p>}
    <form key={mode} className="form" onSubmit={submit}>
      {!(mode==='confirm'&&resetLink)&&<label className="field"><span>Почта</span><input type="email" required autoComplete="email" readOnly={!!user} value={email} onChange={e=>setEmail(e.target.value)}/></label>}
      {(mode==='login'||mode==='confirm')&&<label className="field"><span>Пароль{mode==='confirm'?' (от 12 символов)':''}</span>
        <input name="password" required type="password" minLength={mode==='confirm'?12:1} maxLength={256} autoComplete={mode==='confirm'?'new-password':'current-password'}/></label>}
      {live&&mode==='confirm'&&<label className="field">
        <span>Повторите пароль</span>
        <input type="password" name="repeat" required minLength={12} maxLength={256} autoComplete="new-password"/>
      </label>}
      {live&&mode==='recover'&&<p className="muted small">Пришлём на почту ссылку — по ней вы зададите новый пароль. Поездки и файлы сохранятся.</p>}
      {problem&&<p className="error" role="alert">{problem}</p>}
      {notice&&<p className="notice" role="status">{notice}</p>}
      <div className="form-actions">
        <button className="btn btn-primary" disabled={busy||!ready}>{!ready?'Проверяем вход…':busy?'Подождите…':mode==='login'?'Войти':mode==='confirm'?'Сохранить пароль':live&&mode==='signup'?'Создать аккаунт':'Прислать ссылку'}</button>
        {live&&!user&&mode!=='signup'&&<button type="button" className="link-btn" disabled={busy} onClick={()=>switchMode(mode==='login'?'recover':'login')}>
          {mode==='login'?'Забыли пароль?':'← Ко входу'}
        </button>}
        {!live&&!user && ['login','signup','recover'].filter(v=>v!==mode).map(v=><button key={v} type="button" className="btn" disabled={busy} onClick={()=>{setMode(v);setNotice('');setProblem('')}}>
          {v==='login'?'Ко входу':v==='signup'?'Регистрация':'Забыли пароль?'}</button>)}
      </div>
    </form>
  </section>
}
