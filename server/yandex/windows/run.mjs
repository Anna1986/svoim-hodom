import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync,openSync,closeSync,unlinkSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createInterface} from 'node:readline/promises'
import {Writable} from 'node:stream'
import {stdin,stdout} from 'node:process'
import {operation,Stop,ensure,apiClient,deploy,hash,nameFor,originFor} from './cloud.mjs'
import {bridge} from './bridge.mjs'

const root=fileURLToPath(new URL('.',import.meta.url))
const read=file=>readFileSync(join(root,file))
const tls=process.env.SH_LOCAL_PFX
delete process.env.SH_LOCAL_PFX
async function main(){
  const mode=process.argv[2],budget=Number(process.argv[3])
  ensure(Number(process.versions.node.split('.')[0])>=22,'NODE_22_REQUIRED')
  ensure(['Host','Plan','Postbox','Verify','Prepare','Apply','Start','Inventory'].includes(mode),'ACTION')
  const manifest=JSON.parse(read('manifest.json'))
  for(const [file,digest] of Object.entries(manifest.files))ensure(hash(read(file))===digest,'CHECKSUM')
  function yc(...args){
    try{return execFileSync(process.env.SH_YC_PATH,args,{
      encoding:'utf8',timeout:30000,windowsHide:true,stdio:['ignore','pipe','ignore'],
    }).trim()}catch{throw new Stop('YC_CONFIG_OR_LOGIN')}
  }
  const cloud=yc('config','get','cloud-id')
  const name=nameFor(cloud)
  if(mode==='Host'){console.log(new URL(originFor(cloud)).hostname);return}
  const dir=join(process.env.LOCALAPPDATA,'SvoimHodom-Test',name)
  const file=join(dir,'ledger.json')
  const write=mode==='Postbox'||mode==='Prepare'||mode==='Apply'
  if(write)mkdirSync(dir,{recursive:true})
  const lock=file+'.lock'
  if(write){
    try{closeSync(openSync(lock,'wx'))}catch{throw new Stop('DEPLOYMENT_LOCKED')}
  }
  // In Start keep terminal editing and Ctrl+C, but never echo the digits.
  if(mode==='Start')ensure(stdin.isTTY&&stdout.isTTY,'LOCAL_TERMINAL_REQUIRED')
  const io=mode==='Start'
    ?createInterface({input:stdin,terminal:true,historySize:0,output:new Writable({write(_chunk,_enc,done){done()}})})
    :createInterface({input:stdin,output:stdout})
  try{
    const state=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{}
    const save=()=>{
      ensure(write,'STATE_WRITE_DENIED')
      writeFileSync(file+'.tmp',JSON.stringify(state,null,2),{mode:0o600})
      renameSync(file+'.tmp',file)
    }
    if(mode==='Inventory'){
      ensure(state.operation===operation&&state.name===name&&state.cloud===cloud,'STATE_MISSING')
      console.log('Local inventory only. Verify cloud, ownership labels, IDs and contents before manual removal.')
      console.log(JSON.stringify({operation,name,mark:state.mark,ids:state.ids,expires:state.end?new Date(state.end).toISOString():null}))
      return
    }
    if(write||mode==='Start')ensure(Number.isSafeInteger(budget)&&budget>0&&budget<=10000&&
      (!state.cloud||budget===state.budget),'BUDGET_REQUIRED')
    if(mode==='Start')ensure(tls,'LOCAL_TLS_REQUIRED')
    if(write){
      console.log('Cloud ID:',cloud,'New isolated folder:',name,'Budget agreed (RUB):',budget)
      ensure(await io.question('No automatic spending cap. Type the target folder name to confirm: ')===name,'CANCELLED')
    }
    let mail
    if(['Postbox','Verify','Prepare'].includes(mode))
      mail={sender:await io.question('Dedicated sender on sh-test.<domain> (never default): ')}
    if(mode==='Apply'){
      ensure(state.prepared&&state.end>Date.now(),'PREPARE_FIRST_OR_EXPIRED')
      ensure(await io.question('Dedicated Postbox subdomain verified in the NEW folder? Type YES: ')==='YES','DNS_REQUIRED')
      mail={sender:await io.question('Test sender on sh-test.<domain>: '),recipients:[
        await io.question('Test mailbox A: '),await io.question('Test mailbox B: ')]}
    }
    let token='',until=0
    const request=apiClient(()=>{
      if(Date.now()>=until){
        token=yc('iam','create-token')
        ensure(token.length>20&&!/\s/.test(token),'YC_TOKEN')
        until=Date.now()+900000
      }
      return token
    })
    const mint=sa=>yc('iam','create-token','--impersonate-service-account-id',sa)
    const result=await deploy({cloud,mode,budget,mail,mint,state,save,request,
      site:read('dist-yandex.zip'),api:read('api.zip'),progress:stage=>console.log('Check:',stage)})
    if(mode==='Plan'){console.log('Read-only preflight OK:',name);return}
    if(mode==='Postbox'||mode==='Verify'){
      console.log('Folder:',result.folderId,'Service account:',state.ids.serviceAccounts)
      console.log(mode==='Postbox'?'Only Postbox prerequisites created. Follow WINDOWS.md, then Verify.':'Domain and DKIM verified. Prepare needs separate approval.')
      console.log('24-hour window has NOT started.')
      return
    }
    console.log('Folder:',result.folderId,'Expiration:',new Date(state.end).toISOString())
    if(mode==='Prepare'){console.log('24-hour window active. Apply rechecks Postbox.');return}
    console.log('Anonymous access blocked. Schema, object and session checks OK.')
    if(mode!=='Start')return
    const assets=new Map()
    for(const [path,digest] of Object.entries(manifest.assets)){
      ensure(/^[\w./-]+$/.test(path)&&!path.includes('..'),'INVALID_ASSET')
      const bytes=read('dist-yandex/'+path)
      ensure(hash(bytes)===digest,'STATIC_INTEGRITY')
      assets.set(path,bytes)
    }
    const server=bridge({...result,assets,expires:state.end,tls:{pfx:Buffer.from(tls,'base64'),passphrase:''},
      approve:async(code,signal)=>{
        stdout.write('Enter the six digits from YOUR browser only (hidden), or Enter to cancel: ')
        try{return (await io.question('',{signal}))===code}
        finally{stdout.write('\n')}
      }})
    await new Promise((resolve,reject)=>{
      server.once('error',()=>reject(new Stop('LOCAL_HTTPS_FAILED')))
      server.listen(5443,'127.0.0.1',()=>{
        console.log('Open',result.origin,'in Edge. Press Ctrl+C here when finished.')
        const stop=()=>{server.closeAllConnections();server.close();resolve()}
        io.once('SIGINT',stop)
        process.once('SIGINT',stop)
        setTimeout(stop,Math.min(6900000,Math.max(1,state.end-Date.now()))).unref()
      })
    })
  } finally{
    io.close()
    if(write)unlinkSync(lock)
  }
}
main().catch(e=>{console.error('STOP:',e instanceof Stop?e.message:'LOCAL_OR_PROVIDER_ERROR');process.exitCode=1})
