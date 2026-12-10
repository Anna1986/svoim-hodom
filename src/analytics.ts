import { policy, safeAttribution, safePageUrl, safeReferrer, screenFor, type Goal, type Screen } from './analyticsPolicy'
export type Consent = 'unknown' | 'granted' | 'denied'
const CONSENT='analytics:consent:v1', LEDGER='analytics:goals:v1', REGISTRATION='analytics:registration:v1'
const listeners=new Set<()=>void>()
function readConsent(): Consent {try{const v=localStorage.getItem(CONSENT);return v==='granted'||v==='denied'?v:'unknown'}catch{return 'unknown'}}
let consent=readConsent()
let frame: HTMLIFrameElement|null=null,ready=false,sequence=0,lastNavigation='',previousUrl='',first=true
let current:{screen:Screen;navigation:string}|null=null
let attribution:Record<string,string>={},referrer=''
try{attribution=safeAttribution(location.search);referrer=safeReferrer(document.referrer)}catch{/* No browser environment. */}
const queued:Record<string,unknown>[]=[],seen=new Set<string>()
let removeMessageListener:(()=>void)|null=null
export const getAnalyticsConsent=()=>consent
export function subscribeAnalytics(fn:()=>void){listeners.add(fn);return()=>{listeners.delete(fn)}}
function allowed(){return import.meta.env.PROD&&consent==='granted'&&navigator.onLine}
function post(message:Record<string,unknown>){try{frame?.contentWindow?.postMessage({channel:'svoim-metrika-v1',...message},'*')}catch{/* Never affect app operations. */}}
function stop(){removeMessageListener?.();removeMessageListener=null;frame?.remove();frame=null;ready=false;queued.length=0;lastNavigation='';previousUrl='';first=true}
export function setAnalyticsConsent(value:'granted'|'denied'){
  consent=value;try{localStorage.setItem(CONSENT,value)}catch{/* Consent is remembered only for this tab. */}
  if(value==='denied'){stop();try{localStorage.removeItem(REGISTRATION)}catch{}}
  listeners.forEach(fn=>fn())
  if(value==='granted')sendCurrent()
}
function ensureFrame(){
  if(!allowed()||frame||!current)return
  try{
    const child=document.createElement('iframe')
    child.hidden=true;child.title='Обезличенная аналитика';child.setAttribute('aria-hidden','true');child.tabIndex=-1
    child.setAttribute('sandbox','allow-scripts');child.referrerPolicy='no-referrer'
    // Resolve only the static sibling file: query and hash never enter the frame URL.
    child.src=new URL('analytics-frame.html',location.href.split('#')[0].split('?')[0]).href
    frame=child
    const onMessage=(event:MessageEvent)=>{
      if(event.source!==child.contentWindow||event.data?.channel!=='svoim-metrika-v1')return
      if(event.data.type==='ready'&&!ready&&consent==='granted'){
        ready=true
        const pending=queued.splice(0)
        const initialIndex=pending.findIndex(m=>m.type==='view')
        const initial=initialIndex<0?undefined:pending.splice(initialIndex,1)[0]
        post({type:'init',url:initial?.url||safePageUrl(current!.screen,attribution),referrer})
        if(initial)post(initial) // Establish the visit before a queued registration goal.
        pending.forEach(post)
      }
      if(event.data.type==='blocked')queued.length=0
    }
    window.addEventListener('message',onMessage);removeMessageListener=()=>window.removeEventListener('message',onMessage)
    document.body.appendChild(child)
  }catch{stop()}
}
function dispatch(message:Record<string,unknown>){
  if(!allowed())return
  ensureFrame()
  if(ready)post(message);else if(queued.length<100)queued.push(message)
}
function sendCurrent(){
  if(!allowed()||!current||lastNavigation===current.navigation)return
  const url=safePageUrl(current.screen,first?attribution:{})
  const from=previousUrl||referrer
  lastNavigation=current.navigation;previousUrl=url;first=false
  dispatch({type:'view',url,title:policy.screens[current.screen],referrer:from,sequence:++sequence})
}
export function observeAnalyticsRoute(pathname:string,navigation:string){
  const screen=screenFor(pathname);if(!screen)return
  current={screen,navigation:navigation+':'+pathname};sendCurrent()
}
/** Local operation keys never enter postMessage or Yandex requests, even hashed. */
export function reachGoalOnce(goal:Goal,operationKey:string):void {
  try{
    if(!allowed()||!policy.goals.includes(goal)||!operationKey)return
    const key=goal+':'+operationKey
    if(seen.has(key))return;seen.add(key)
    void (async()=>{
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))
      const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
      const send=()=>{
        if(!allowed())return
        let ledger:string[]=[]
        try{const parsed=JSON.parse(localStorage.getItem(LEDGER)||'[]');if(Array.isArray(parsed))ledger=parsed.filter(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))}catch{}
        if(ledger.includes(hash))return
        try{localStorage.setItem(LEDGER,JSON.stringify([...ledger.slice(-1999),hash]))}catch{/* In-memory dedupe remains active. */}
        dispatch({type:'goal',goal})
      }
      if(navigator.locks)await navigator.locks.request('metrics-goal-'+hash,send);else send()
    })().catch(()=>{/* Fail closed: analytics must never fail an app operation. */})
  }catch{/* Fail closed. */}
}
export function pendingRegistration(userId:string,confirmed:boolean){
  try{
    if(!allowed())return
    if(confirmed)reachGoalOnce('registration_success',userId)
    else localStorage.setItem(REGISTRATION,userId)
  }catch{}
}
export function confirmedRegistration(userId:string,confirmed:boolean){
  try{
    if(confirmed&&localStorage.getItem(REGISTRATION)===userId){localStorage.removeItem(REGISTRATION);reachGoalOnce('registration_success',userId)}
  }catch{}
}
if(typeof window!=='undefined'){
  window.addEventListener('online',()=>sendCurrent())
  window.addEventListener('storage',event=>{
    if(event.key!==CONSENT&&event.key!==null)return
    consent=readConsent();if(consent!=='granted')stop();else sendCurrent();listeners.forEach(fn=>fn())
  })
}
