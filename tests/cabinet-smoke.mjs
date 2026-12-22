import {spawn} from 'node:child_process'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
const origin='http://127.0.0.1:5187'
const proc=spawn(process.execPath,['tests/yandex-sandbox.mjs'],{stdio:['ignore','pipe','inherit']})
try{
  let ready=false
  proc.stdout.on('data',data=>{if(data.toString().includes('cabinet.html'))ready=true})
  for(let i=0;i<100&&!ready&&proc.exitCode===null;i++)await delay(100)
  assert.ok(ready)
  for(const path of ['/tests/cabinet.html','/tests/cabinet.jsx','/src/pages/TripsList.tsx','/src/pages/Trash.tsx','/src/pages/TripForm.tsx','/src/db.ts','/src/supabase.ts']){
    const response=await fetch(origin+path)
    assert.equal(response.status,200,path)
    const source=await response.text()
    if(path==='/src/db.ts')assert.match(source,/sandbox-cabinet-/)
    if(path==='/src/supabase.ts')assert.doesNotMatch(source,/https:\/\/[^'"]+\.supabase\.co/)
  }
  const email='smoke@example.invalid', password='synthetic-testing'
  const post=async(path,data,token)=>{
    const response=await fetch(origin+'/v1/'+path,{method:'POST',headers:{origin,'Content-Type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(data)})
    assert.equal(response.status,200,path)
    return {link:response.headers.get('x-demo-mail'),...await response.json()}
  }
  const {link}=await post('signup',{email})
  await post('confirm',{email,password,token:link})
  const {token}=await post('login',{email,password})
  for(const [base,trashedAt] of [[0,null],[1,123],[2,null]]){
    const data={id:'demo',title:'Проверка',trashedAt}
    await post('sync',{tripId:'demo',cursor:base,operations:[{id:'demo',kind:'trip',deleted:false,base,key:'test'+base,data}]},token)
    const {trips}=await post('trips',{},token)
    assert.equal(trips[0].trash,trashedAt!==null)
  }
  console.log('Cabinet modules, isolated DB, login, create, trash and restore OK')
}finally{proc.kill()}
