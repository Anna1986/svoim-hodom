// Run after build:yandex with an isolated Playwright install and loopback API.
const assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
const base='http://127.0.0.1:5192/'
const password=crypto.randomUUID()
const button=(p,name)=>p.getByRole('button',{name,exact:true}).first()
const go=(p,path)=>p.evaluate(path=>{location.hash=path},path)
let step='launch'
async function run(enablePlanner,seedPlanningOrder){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  const unexpected=[]
  const profile=async width=>{
    const p=await browser.newPage({viewport:{width,height:880}})
    p.setDefaultTimeout(10000)
    p.on('request',req=>{
      if(/^https?:/.test(req.url())&&!req.url().startsWith(base))unexpected.push(req.resourceType())
    })
    await p.addInitScript(()=>{
      window.blockedMaps=0
      document.addEventListener('securitypolicyviolation',e=>{
        if(/openstreetmap|komoot/.test(e.blockedURI))window.blockedMaps++
      })
    })
    await p.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort())
    await p.goto(base)
    return p
  }
  const login=async(p,email)=>{
    await button(p,'Войти').waitFor()
    await p.locator('#account input[type=email]').fill(email)
    await p.locator('#account input[type=password]').fill(password)
    await button(p,'Войти').click()
    await p.locator('.route-nav').waitFor()
  }
  const register=async(a,email)=>{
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
    await login(a,email)
    await a.locator('.name-prompt input').fill('Тест')
    await button(a,'Сохранить имя').click()
    await a.locator('.name-prompt').waitFor({state:'hidden'})
  }
  try{
    step='two isolated profiles'
    const a=await profile(390),b=await profile(1280)
    const planner=crypto.randomUUID()+'@example.invalid'
    const customer=crypto.randomUUID()+'@example.invalid'
    await register(a,customer)
    await register(b,planner)
    await enablePlanner(planner)
    step='create private trip and event'
    await a.getByText('Новое путешествие',{exact:true}).first().click()
    await a.getByPlaceholder('Например, Италия на майские').fill('Маршрут SH43')
    await button(a,'Создать поездку').click()
    await a.locator('h1').filter({hasText:'Маршрут SH43'}).waitFor()
    const trip=new URL(a.url()).hash.slice(1).split('?')[0]

    await go(a,trip+'/items/new?category=voucher')
    await a.getByPlaceholder(/Большой театр/).fill('Только событие')
    await a.getByPlaceholder('Название или адрес',{exact:true}).first().fill('Тестовое место')
    await a.locator('input[type=date]').first().fill('2031-01-15')
    await a.locator('input[type=file][multiple]').setInputFiles({name:'event.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic')})
    await a.getByText('event.txt').first().waitFor()
    await button(a,'Сохранить').click()
    await a.locator('h1').filter({hasText:'Только событие'}).waitFor()
    step='open event invitation'
    await button(a,'Добавить участника').click()
    await button(a,'Отправить приглашение').click()
    const link=await a.locator('.invite-link .break').innerText()
    assert(link.startsWith(base+'#/event-join/'))
    await go(b,new URL(link).hash)
    await button(b,'Присоединиться').click()
    await b.getByText(/Приглашённое событие/).waitFor()
    step='file read'
    const [download]=await Promise.all([b.waitForEvent('download'),b.getByRole('button',{name:/Скачать event.txt/}).click()])
    const chunks=[]
    for await(const chunk of await download.createReadStream())chunks.push(chunk)
    assert.equal(Buffer.concat(chunks).toString(),'synthetic')
    await go(b,trip)
    await b.getByText('Поездка не найдена.').waitFor()
    step='remove event member'
    await a.keyboard.press('Escape')
    await button(a,'Добавить участника').click()
    await button(a,'Убрать').click()
    await button(a,'Точно убрать?').click()
    await a.getByText(/Пока никто не присоединился/).waitFor()
    await go(b,new URL(link).hash)
    await b.getByText(/Приглашение больше не действует/).waitFor()
    console.log('PASS event invitation, restricted file download, trip isolation, revocation')
    step='local map'
    await go(a,trip+'?folder=route&rview=map')
    await a.locator('.plan-map-notice').filter({hasText:'На схеме только сохранённые координаты'}).waitFor()
    await a.waitForTimeout(900)
    assert.equal(await a.evaluate(()=>window.blockedMaps),0)
    assert.deepEqual(unexpected,[])
    console.log('PASS local place input and map without geocoder or tile requests')
    step='consent'
    await go(a,'/settings')
    await button(a,'Открыть поддержке доступ к поездкам').click()
    await button(a,'Открыть доступ на 24 часа').click()
    await button(a,'Закрыть доступ').waitFor()
    await go(b,'/admin')
    await b.locator('a[href*="/admin/u/"]').first().click()
    await b.getByText('Маршрут SH43',{exact:true}).first().waitFor()
    await button(a,'Закрыть доступ').click()
    await button(a,'Открыть поддержке доступ к поездкам').waitFor()
    await a.getByText(/Поддержка открывала ваши поездки/).waitFor()
    step='support revoked'
    await b.reload()
    await login(b,planner)
    await b.getByText(/Не получилось загрузить данные|Пользователь закрыл доступ/).waitFor()
    assert.equal(await b.getByText('Маршрут SH43',{exact:true}).count(),0)
    console.log('PASS support consent, audit and withdrawal')
    step='new requests hidden, existing orders retained'
    const order=await seedPlanningOrder(customer)
    await go(a,'/planning/new')
    await a.waitForURL('**/#/trips')
    await a.getByRole('link',{name:'Мои заявки',exact:true}).click()
    await a.locator('.planning-order-card').first().waitFor()
    assert.equal(await a.locator('a[href*="/planning/new"],.planning-form').count(),0)
    step='planner composition'
    await go(b,'/admin/orders/'+order)
    await button(b,'Создать путешествие').click()
    await b.waitForURL(/#\/trips\/[a-f0-9-]{36}(?:\?|$)/,{timeout:10000})
    await b.locator('h1').filter({hasText:'Тестовое направление'}).waitFor()
    const draft=new URL(b.url()).hash.split('?')[0]
    await go(a,draft)
    await a.getByText('Поездка не найдена.').waitFor()
    step='handoff'
    await go(b,'/admin/orders/'+order)
    await button(b,'Передать путешествие заказчику').click()
    await b.getByText(/Путешествие передано заказчику/).waitFor()
    await go(a,'/planning/'+order)
    await button(a,'Открыть готовое путешествие').click()
    await a.waitForURL(url=>url.hash.split('?')[0]===draft,{timeout:10000})
    await a.locator('h1').filter({hasText:'Тестовое направление'}).waitFor()
    assert.equal(new URL(a.url()).hash.split('?')[0],draft)
    await go(a,draft+'/budget')
    await button(a,'Задать бюджет').click()
    await a.locator('.budget-limit-form input').fill('3000')
    await button(a,'Сохранить бюджет').click()
    await a.locator('[data-budget=planned]').filter({hasText:/3.000/}).waitFor()
    step='verify customer write from planner'
    for(const p of [a,b]){
      await go(p,'/settings')
      await button(p,'Синхронизировать').click()
      await p.locator('.profile-sync .sync-ok').waitFor()
    }
    await go(b,draft+'/budget')
    await b.locator('[data-budget=planned]').filter({hasText:/3.000/}).waitFor()
    console.log('PASS existing order, private draft, same UUID on delivery and customer edit')
  }finally{await browser.close()}
}
import('./yandex-app.mjs').then(async({server,enablePlanner,seedPlanningOrder})=>{
  try{await run(enablePlanner,seedPlanningOrder)}catch(e){
    console.error(step,e.name,e.stack?.match(/browser.cjs:\d+/)?.[0])
    process.exitCode=1
  }finally{server.closeAllConnections();server.close()}
})
