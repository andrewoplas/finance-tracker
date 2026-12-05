import { createClient } from '@supabase/supabase-js';
import { handleQuickLog } from '@/lib/finance/quick-log/http';
import { json } from '@/lib/finance/sms/http';
import type { Database } from '@/types/supabase';
import { logConfigError } from '@/lib/server/log-error';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request) {
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
 if(!url||!key){logConfigError('quick-log');return json({error:'Quick log unavailable'},503);}
 const db=createClient<Database>(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 return handleQuickLog(request,async ({p_date,p_digest,...args})=>{const {data,error}=await db.rpc('submit_quick_log',{...args,p_date:p_date??undefined,p_digest:p_digest??undefined});return {data,error};});
}
