const { chromium, webkit } = require('playwright')
const assert = require('node:assert/strict')
const base='http://127.0.0.1:5192/'
const button=(page,name)=>page.getByRole('button',{name,exact:true}).first()
const go=(page,hash)=>page.evaluate(path=>{location.hash=path},hash)
const run=async(engine,width)=>{
  const browser=await engine.launch(engine===chromium?{executablePath:process.env.CHROMIUM_PATH}:{})
  const errors=[],external=[]
  const profile=async()=>{
    const page=await browser.newPage({viewport:{width,height:880}})
    page.setDefaultTimeout(7000)
    page.on('pageerror',e=>errors.push(e.name))
    page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(base))external.push(r.resourceType())})
    page.on('dialog',d=>d.accept())
    return page
  }
  const id=crypto.randomUUID()
  const password=crypto.randomUUID()
  const owner=id+'@example.invalid',guest='b'+owner
  const login=async(p,email)=>{
    await button(p,'Войти').waitFor()
    await p.locator('#account input[type=email]').fill(email)
    await p.locator('#account input[type=password]').fill(password)
    await button(p,'Войти').click()
    await p.locator('.route-nav').waitFor()
  }
  const register=async(p,email,name)=>{
    await p.goto(base)
    await button(p,'Регистрация').click()
    await p.getByLabel('Почта').fill(email)
    await button(p,'Прислать ссылку').click()
    await p.locator('.notice').waitFor()
    await p.goto(base+'mail')
    await p.locator('input').fill(email)
    await button(p,'Открыть письмо').click()
    step='confirmation'
    await p.locator('#account input[type=email]').fill(email)
    assert(!p.url().includes('token'))
    await p.locator('#account input[type=password]').fill(password)
    await button(p,'Сохранить пароль').click()
    await login(p,email)
    await p.locator('.name-prompt input').fill(name)
    await button(p,'Сохранить имя').click()
    await p.locator('.name-prompt').waitFor({state:'hidden'})
    await p.getByText('Пока нет путешествий').waitFor()
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  const sync=async p=>{
    await go(p,'/settings')
    await button(p,'Синхронизировать').click()
    await p.locator('.profile-sync .sync-ok').waitFor()
  }
  let step='registration'
  try{
    const a=await profile()
    await register(a,owner,'Тест А')
    step='offline trip'
    await a.evaluate(()=>navigator.serviceWorker.ready.then(()=>true))
    await a.context().setOffline(true)
    await a.getByText('Новое путешествие',{exact:true}).first().click()
    await a.getByPlaceholder('Например, Италия на майские').fill('Синтетика')
    await button(a,'Создать поездку').click()
    await a.locator('h1').filter({hasText:'Синтетика'}).waitFor()
    const trip=new URL(a.url()).hash.slice(1).split('?')[0]
    step='offline reload'
    await a.reload()
    await button(a,'Войти').waitFor()
    await a.context().setOffline(false)
    step='lost response'
    const {keys,loseReply}=await import('./yandex-app.mjs')
    loseReply()
    await login(a,owner)
    await a.getByRole('alert').first().waitFor()
    await a.reload()
    await login(a,owner)
    await a.locator('h1').filter({hasText:'Синтетика'}).waitFor()
    assert(keys.length>=2 && keys[0]===keys[1])
    step='budget'
    await go(a,trip+'/budget')
    await button(a,'Задать бюджет').click()
    await a.locator('.budget-limit-form input').fill('5000')
    await button(a,'Сохранить бюджет').click()
    await a.locator('[data-budget=planned]').filter({hasText:/5.000/}).waitFor()
    step='event and file'
    await go(a,trip+'/items/new?category=voucher')
    await a.getByPlaceholder(/Большой театр/).fill('Событие А')
    await a.locator('input[inputmode=decimal]').fill('1500')
    await a.locator('input[type=file][multiple]').setInputFiles({name:'ticket.txt',mimeType:'text/plain',buffer:Buffer.from('test')})
    await a.getByText('ticket.txt').first().waitFor()
    await button(a,'Сохранить').click()
    await a.locator('h1').filter({hasText:'Событие А'}).waitFor()
    const item=new URL(a.url()).hash.slice(1)
    await sync(a)
    step='clean device'
    const fresh=await profile()
    await fresh.goto(base)
    await login(fresh,owner)
    await go(fresh,item)
    await fresh.getByText('ticket.txt').first().waitFor()
    await go(fresh,trip+'/budget')
    await fresh.locator('[data-budget=remaining]').filter({hasText:/3.500/}).waitFor()
    step='layout'
    for (const size of [320,768,1024,1440,width]){
      await fresh.setViewportSize({width:size,height:880})
      assert(await fresh.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    }
    step='PDF ticket'
    await go(fresh,trip+'/items/new?category=flight')
    const ticket=fresh.locator('.ticket-import input[type=file]')
    await ticket.setInputFiles({name:'test.pdf',mimeType:'application/pdf',buffer:Buffer.from(require('./synthetic-ticket.cjs').pdfBody)})
    await fresh.getByText(/Из файла заполнено:/).waitFor({timeout:45000})
    assert((await fresh.getByLabel('Название *',{exact:true}).inputValue()).includes('6512'))
    step='image OCR'
    await go(fresh,'/trips')
    await fresh.locator('.cabinet-heading').waitFor()
    await go(fresh,trip+'/items/new?category=flight')
    const image=await fresh.evaluate(()=>{
      const canvas=document.createElement('canvas')
      canvas.width=1300;canvas.height=600
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='white';ctx.fillRect(0,0,1300,600)
      ctx.fillStyle='black';ctx.font='36px monospace'
      const lines=['ITINERARY RECEIPT','Booking reference: LM8K2P','Flight DP 6512','From: KUF Samara','To: VKO Moscow','Departure 29 NOV 2027 21:40','Arrival 29 NOV 2027 22:15']
      lines.forEach((line,i)=>ctx.fillText(line,40,65+i*70))
      return canvas.toDataURL('image/jpeg',0.95).split(',')[1]
    })
    await ticket.setInputFiles({name:'test.jpg',mimeType:'image/jpeg',buffer:Buffer.from(image,'base64')})
    await fresh.locator('.import-note').waitFor({timeout:120000})
    const recognized=(await fresh.getByLabel('Название *',{exact:true}).inputValue()).includes('6512')
    console.log(engine.name(),'image OCR',recognized?'recognized':'manual review')
    assert(await fresh.getByLabel('Название *',{exact:true}).isEditable())
    step='backup'
    await go(fresh,'/settings')
    await fresh.evaluate(()=>Object.defineProperty(navigator,'canShare',{value:()=>false}))
    const download=fresh.waitForEvent('download')
    await button(fresh,'Сохранить копию').click()
    const backup=await require('node:fs/promises').readFile(await (await download).path())
    const {payload,sha256}=JSON.parse(backup)
    assert.equal(require('node:crypto').createHash('sha256').update(payload).digest('hex'),sha256)
    const saved=JSON.parse(payload)
    assert.deepEqual([saved.trips.length,saved.items.length,saved.files.length],[1,1,1])
    assert.equal(saved.files[0].content,Buffer.from('test').toString('base64'))
    const restore=buffer=>fresh.locator('input[type=file]').setInputFiles({name:'test.json',mimeType:'application/json',buffer})
    await fresh.context().setOffline(true)
    await go(fresh,item)
    await fresh.locator('.form-actions').getByRole('button',{name:'Удалить',exact:true}).click()
    await fresh.locator('.cabinet-trip').waitFor()
    await go(fresh,item)
    await fresh.getByText('Запись не найдена.').waitFor()
    await go(fresh,'/settings')
    for(let i=0;i<2;i++){
      await restore(Buffer.from(JSON.stringify({payload,sha256:'bad'})))
      await fresh.getByText(/Контрольная сумма/).waitFor()
      await restore(backup)
      await fresh.getByText(/Готово: поездок — 1, записей — 1, файлов — 1/).waitFor()
    }
    await fresh.context().setOffline(false)
    await sync(fresh)
    await go(fresh,item)
    await fresh.getByText('ticket.txt').first().waitFor()
    const visible=await fresh.locator('.att-name[href^="blob:"]').first().evaluate(async a=>(await fetch(a.href)).text())
    assert.equal(visible,'test')
    step='invite'
    const b=await profile()
    await register(b,guest,'Тест Б')
    await go(b,item)
    await b.getByText('Запись не найдена.').waitFor()
    await go(a,trip)
    await button(a,'Попутчики').click()
    await a.locator('input[type=radio]').last().check()
    await button(a,'Отправить приглашение').click()
    const url=await a.locator('.invite-link span').innerText()
    await go(b,new URL(url).hash)
    await button(b,'Присоединиться').click()
    await b.locator('h1').filter({hasText:'Синтетика'}).waitFor()
    await go(b,item)
    await b.getByText('ticket.txt').first().waitFor()
    assert.equal(await b.getByText('Редактировать',{exact:true}).count(),0)
    step='role'
    await button(a,'Закрыть').click()
    await button(a,'Попутчики').click()
    await button(a,'Разрешить менять').click()
    await button(a,'Только просмотр').waitFor()
    await sync(b)
    await go(b,item)
    await b.getByText('Редактировать',{exact:true}).waitFor()
    await button(a,'Убрать').click()
    await button(a,'Точно убрать?').click()
    await a.getByText('Пока в поездке только вы.').waitFor()
    await sync(b)
    await go(b,item)
    await b.getByText('Запись не найдена.').waitFor()
    step='trash and restore'
    await button(a,'Закрыть').click()
    await a.locator('details.cabinet-actions summary').click()
    await button(a,'В корзину').click()
    await a.getByText('Пока нет путешествий').waitFor()
    await sync(a)
    await sync(fresh)
    await go(fresh,'/settings/trash')
    await button(fresh,'Восстановить').click()
    await fresh.getByText('Корзина пуста.').waitFor()
    await sync(fresh)
    await go(fresh,item)
    await fresh.getByText('ticket.txt').first().waitFor()
    step='password recovery and expired session'
    await go(fresh,'/reset-password')
    await button(fresh,'Прислать ссылку').click()
    await fresh.getByText(/Если адрес подходит/).waitFor()
    await fresh.goto(base+'mail')
    await fresh.locator('input').fill(owner)
    await button(fresh,'Открыть письмо').click()
    await fresh.locator('#account input[type=email]').fill(owner)
    await fresh.locator('#account input[type=password]').fill(crypto.randomUUID())
    await button(fresh,'Сохранить пароль').click()
    await button(fresh,'Войти').waitFor()
    await go(a,'/settings')
    await button(a,'Синхронизировать').click()
    await button(a,'Войти снова').waitFor()
    await button(a,'Войти снова').click()
    await login(a,guest)
    await go(a,item)
    await a.getByText('Запись не найдена.').waitFor()
    step='public sharing'
    await go(a,'/s/obsolete')
    await a.getByText('Срок действия ссылки завершён').waitFor()
    assert.deepEqual(errors,[])
    assert.deepEqual(external,[])
    console.log(engine.name(),width,'PASS')
  }catch(e){
    console.error(engine.name(),width,step,errors,e.name,e.stack?.match(/browser.cjs:\d+/)?.[0])
    process.exitCode=1
  }finally{await browser.close()}
}
import('./yandex-app.mjs').then(async ({server})=>{
  try {
    await run(webkit,390)
    if(!process.env.ONLY_WEBKIT)await run(chromium,1440)
  } finally {server.closeAllConnections();server.close()}
})
