// Local console only. The distributed entry point contains no destination writer.
import {createInterface} from 'node:readline/promises'
import {stdin,stdout} from 'node:process'
import {Writable} from 'node:stream'
import {mkdir} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomBytes} from 'node:crypto'
import {sourceReader} from './migration-source.mjs'
import {sealSource,verifySource,delta} from './source-archive.mjs'

function terminal(){
  if(!stdin.isTTY||!stdout.isTTY)throw Error('LOCAL_TERMINAL_REQUIRED')
  const io=createInterface({input:stdin,terminal:true,historySize:0,
    output:new Writable({write(_chunk,_enc,done){done()}})})
  io.on('SIGINT',()=>{io.close();process.exit(1)})
  return {
    async ask(prompt){
      stdout.write(prompt+' (hidden): ')
      try{return await io.question('')}finally{stdout.write('\n')}
    },
    close:()=>io.close()
  }
}

export async function operator(args,{send=fetch,consoleInput=terminal,
  directory=join(process.env.LOCALAPPDATA||homedir(),'SH43-Migration')}={}){
  const [mode='DryRun',...params]=args
  if(Number(process.versions.node.split('.')[0])<22)throw Error('NODE_22_REQUIRED')
  if(mode==='DryRun'&&!params.length)return {status:'OFFLINE',network:false,filesWritten:0}
  const exporting=mode==='Export'&&params.length===1&&params[0]==='--read-only'
  const verifying=mode==='Verify'&&params.length===2
  const comparing=mode==='Delta'&&params.length===4
  if(!exporting&&!verifying&&!comparing)throw Error('INVALID_MODE')
  if(!exporting)for(let i=0;i<params.length;i+=2){
    if(!/^source-[a-f0-9]{24}\.sh43$/.test(params[i])||!/^([a-f0-9]{64})$/.test(params[i+1]))throw Error('INVALID_RECEIPT')
  }
  const io=consoleInput()
  try{
    if(exporting&&(process.env.NODE_DEBUG||process.env.NODE_DEBUG_NATIVE||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||process.env.SSLKEYLOGFILE||
      process.execArgv.some(v=>/^--(inspect|tls-keylog)/.test(v))))throw Error('UNSAFE_RUNTIME')
    if(exporting&&await io.ask('Type READ to read Supabase and save an encrypted local archive')!=='READ')throw Error('CANCELLED')
    const password=await io.ask('Archive passphrase, 20+ characters, keep separately')
    if(exporting){
      if(password.length<20||password.length>512||password.startsWith('sb_secret_')||
        password!==await io.ask('Repeat archive passphrase'))throw Error('PASSPHRASE')
      await mkdir(directory,{recursive:true,mode:0o700})
      const key=await io.ask('Dedicated temporary Supabase secret key')
      if(key===password)throw Error('PASSPHRASE')
      const source=await sourceReader(key,send).snapshot()
      const file='source-'+randomBytes(12).toString('hex')+'.sh43'
      const receipt=await sealSource(source,join(directory,file),password)
      return {status:'LOCAL_READBACK_OK',file,...receipt}
    }
    const first=await verifySource(join(directory,params[0]),password,params[1])
    if(verifying)return {status:'VERIFIED_OFFLINE',...first.receipt}
    const last=await verifySource(join(directory,params[2]),password,params[3])
    return {status:'COMPARED_OFFLINE',same:first.receipt.snapshot===last.receipt.snapshot,delta:delta(first,last)}
  }finally{io.close()}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  try{console.log(JSON.stringify(await operator(process.argv.slice(2)),null,2))}
  catch(e){
    const reason=/^(?:CHECK_SUPABASE_SECRET_KEY|SOURCE_[A-Z_]+|NODE_22_REQUIRED|UNSAFE_RUNTIME|LOCAL_TERMINAL_REQUIRED|CANCELLED|INVALID_MODE|INVALID_RECEIPT|PASSPHRASE|ARCHIVE_MISMATCH|UNSUPPORTED_ACTIVE_DATA)$/.test(e.message)?e.message:'LOCAL_CHECK_FAILED'
    console.error('STOP',reason)
    process.exitCode=1
  }
}
