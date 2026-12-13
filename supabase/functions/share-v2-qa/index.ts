// QA-only entrypoint. NEVER deploy alongside production or replace P0 before approval.
import { createClient } from 'npm:@supabase/supabase-js@2.119.0'
import { createPublicHandler } from '../_shared/public-handler.ts'
Deno.serve(createPublicHandler(name => Deno.env.get(name), () => {
  const client=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}})
  return {
    async user(jwt) { const {data,error}=await client.auth.getUser(jwt);return error?null:data.user?.id??null },
    async rpc(action,values) { const {data,error}=await client.rpc('public_share_v2_rpc',{p_action:action,...values});if(error)throw new Error('unavailable');return data },
    async rate(bucket,limit) { const {data,error}=await client.rpc('public_share_rate_v2',{p_bucket:bucket,p_limit:limit});return !error && data===true },
  }
}))
