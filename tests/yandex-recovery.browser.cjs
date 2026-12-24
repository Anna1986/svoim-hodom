// Run after build:yandex with an isolated Playwright install and loopback API.
const assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
const base='http://127.0.0.1:5192/'
const password=crypto.randomUUID(),phrase=crypto.randomUUID(),email=crypto.randomUUID()+'@example.invalid'
const button=(p,name)=>p.getByRole('button',{name,exact:true}).first()
const go=(p,path)=>p.evaluate(path=>{location.hash=path},path)
let step='launch'
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  const profile=async width=>{
    const p=await browser.newPage({viewport:{width,height:880}})
    p.setDefaultTimeout(10000)
    await p.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort())
    await p.goto(base)
    return p
  }
  const login=async p=>{
    await button(p,'Войти').waitFor()
    await p.locator('#account input[type=email]').fill(email)
    await p.locator('#account input[type=password]').fill(password)
    await button(p,'Войти').click()
    await p.locator('.route-nav').waitFor()
  }
  const budget=async(p,trip,value)=>{
    await go(p,trip+'/budget')
    await button(p,'Задать бюджет').click()
    await p.locator('.budget-limit-form input').fill(value)
    await button(p,'Сохранить бюджет').click()
    await p.locator('[data-budget=planned]').filter({hasText:new RegExp(value[0]+'.000')}).waitFor()
  }
  const sync=async p=>{
    await go(p,'/settings')
    await button(p,'Синхронизировать').click()
    await p.locator('.profile-sync .sync-ok').waitFor()
  }
  try{
    step='synthetic account'
    const a=await profile(390)
    await button(a,'Регистрация').click()
    await a.locator('#account input[type=email]').fill(email)
    await button(a,'Прислать ссылку').click()
    await a.locator('.notice').waitFor()
    await a.goto(base+'mail')
    await a.locator('input').fill(email)
    await button(a,'Открыть письмо').click()
    await a.locator('#account input[type=email]').fill(email)
    await a.locator('#account input[type=password]').fill(password)
    await button(a,'Сохранить пароль').click()
    await login(a)
    await a.locator('.name-prompt input').fill('Тест')
    await button(a,'Сохранить имя').click()
    await a.locator('.name-prompt').waitFor({state:'hidden'})
    step='create'
    await a.getByText('Новое путешествие',{exact:true}).first().click()
    await a.getByPlaceholder('Например, Италия на майские').fill('Маршрут SH43')
    await button(a,'Создать поездку').click()
    await a.locator('h1').filter({hasText:'Маршрут SH43'}).waitFor()
    const trip=new URL(a.url()).hash.slice(1).split('?')[0]
    await sync(a)
    step='other device'
    const b=await profile(1280)
    await login(b)
    await go(b,trip)
    await b.locator('h1').filter({hasText:'Маршрут SH43'}).waitFor()
    step='offline write'
    await a.context().setOffline(true)
    await budget(a,trip,'5000')
    step='remote write'
    await budget(b,trip,'7000')
    await sync(b)
    step='review'
    await a.context().setOffline(false)
    await button(a,'Сравнить версии').click()
    const panel=a.getByRole('region',{name:'Сверка правок'})
    await panel.getByText(/На устройстве.*5000/).waitFor()
    await panel.getByText(/На сервере.*7000/).waitFor()
    assert(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await button(a,'Отложить').click()
    await a.reload()
    await login(a)
    await button(a,'Сравнить версии').click()
    await button(a,'Принять с сервера').click()
    await go(a,trip+'/budget')
    await a.locator('[data-budget=planned]').filter({hasText:/7.000/}).waitFor()
    step='save view'
    await sync(a)
    await a.getByText('Личный маршрут без сети',{exact:true}).click()
    await a.locator('input[name=phrase]').fill(phrase)
    await button(a,'Сохранить маршрут без сети').click()
    await a.getByText(/Маршрут сохранён/).waitFor()
    assert(await a.evaluate(()=>!JSON.stringify(localStorage).includes('Маршрут SH43')))
    step='locked after offline reload'
    await a.evaluate(()=>navigator.serviceWorker.ready.then(()=>true))
    await a.context().setOffline(true)
    await a.reload()
    await button(a,'Войти').waitFor()
    assert(!await a.getByText('Маршрут SH43').count())
    await a.getByText('Личный маршрут без сети',{exact:true}).click()
    const unlock=async(address,pass)=>{
      await a.locator('details input[type=email]').fill(address)
      await a.locator('details input[name=phrase]').fill(pass)
      await button(a,'Открыть маршрут').click()
    }
    await unlock('another@example.invalid',phrase)
    await a.getByText(/Маршрут недоступен/).waitFor()
    assert(!await a.getByText('Маршрут SH43').count())
    step='unlock read-only'
    await unlock(email,phrase)
    await a.getByText('Маршрут SH43').waitFor()
    assert.equal(await a.locator('.route-nav').count(),0)
    await a.context().setOffline(false)
    await a.getByText('Маршрут SH43').waitFor({state:'hidden'})
    step='online re-authentication'
    await login(a)
    await go(a,trip+'/budget')
    await a.locator('[data-budget=planned]').filter({hasText:/7.000/}).waitFor()
    console.log('PASS conflict, defer, reload, accept server, offline isolation and unlock')
  }finally{await browser.close()}
}
import('./yandex-app.mjs').then(async({server})=>{
  try{await run()}catch(e){
    console.error(step,e.name,e.stack?.match(/browser.cjs:\d+/)?.[0])
    process.exitCode=1
  }finally{server.closeAllConnections();server.close()}
})
