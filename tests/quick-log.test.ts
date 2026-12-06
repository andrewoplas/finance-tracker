import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {handleQuickLog} from '../lib/finance/quick-log/http';
import {handleChatGptQuickLog} from '../lib/finance/quick-log/chatgpt';
import {API_KEY_BEARER,apiExpenseRpc} from '../lib/api/expense';
const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const cash='20000000-0000-4000-8000-000000000001',card='20000000-0000-4000-8000-000000000002',foreign='20000000-0000-4000-8000-000000000003';
const food='30000000-0000-4000-8000-000000000001',token='ft_quick_'+'a'.repeat(64),apiKey='ft_key_'+'e'.repeat(64);
const migrations=['001_initial_schema','002_add_wallets','003_ledger_integrity','004_financial_operations','005_rebuildable_balances','006_financial_workflows','007_history_only_import','20261007035014_tags_and_planned_items','20261007070000_card_sms_inbox','20261007190256_quick_log','20261010000000_conversational_quick_log','20261011000000_expense_time_category','20261011010000_quick_log_time_category','20261012000000_quick_log_quoted_description','20261206000000_session_quick_log_preview','20261206020000_api_keys'];
async function fixture(){
 const db=new PGlite();await db.exec(`create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb);create role authenticated;create role anon;create role service_role;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
 for(const name of migrations)await db.exec(await readFile(`supabase/migrations/${name}.sql`,'utf8'));
 await db.exec(`insert into auth.users values('${owner}','{}'),('${other}','{}');select set_config('request.jwt.claim.sub','${owner}',false);insert into accounts(id,user_id,name,type,balance) values('${cash}','${owner}','Cash','cash',0),('${card}','${owner}','RCBC Flex Visa','credit-card',0),('${foreign}','${other}','Other Bank','bank',0);insert into tags(id,user_id,name) values('${food}','${owner}','Food');grant usage on schema public,auth to authenticated,anon;grant select on transactions to authenticated;`);
 const key=(value=token)=>(db.query<{r:{id:string}}>('select manage_quick_log_credential($1,$2::jsonb) r',['create',JSON.stringify({label:'Synthetic client',token_hash:createHash('sha256').update(value).digest('hex')})]));
 const parse=async(text:string,date='2026-10-07')=>(await db.query<{r:Record<string,unknown>}>('select finance_private.parse_quick_log($1,$2::uuid,$3::date) r',[text,owner,date])).rows[0].r;
 const invoke=async(text:string,action='preview',id:string=randomUUID(),date:string|null=null,digest:string|null=null,value=token)=>(await db.query<{r:Record<string,unknown>}>('select submit_quick_log($1,$2::uuid,$3,$4,$5::date,$6) r',[value,id,text,action,date,digest])).rows[0].r;
 const count=async(table:string)=>Number((await db.query<{n:string}>(`select count(*)::text n from ${table}`)).rows[0].n);
 return {db,key,parse,invoke,count};
}
/** Mint an app API key for `user` (signed-in session), then drop back to no session. */
async function mintApiKey(db:PGlite,scope:'read'|'write'='write',value=apiKey,user=owner){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
 await db.query('select manage_api_key($1,$2::jsonb)',['create',JSON.stringify({label:`Synthetic ${scope}`,scope,key_hash:createHash('sha256').update(value).digest('hex')})]);
 await db.exec("select set_config('request.jwt.claim.sub','',false)");
}
/** The production chatgpt route wiring: handleQuickLog over api_request with API keys. */
const apiForward=(db:PGlite)=>(request:Request)=>handleQuickLog(request,apiExpenseRpc(async({p_key,p_action,p_args})=>({data:(await db.query<{r:unknown}>('select api_request($1,$2,$3::jsonb) r',[p_key,p_action,JSON.stringify(p_args)])).rows[0].r,error:null})),API_KEY_BEARER);
test('separate shorthand parser requires owned explicit account, exact amounts and safe explicit tags',async()=>{
 const {db,parse}=await fixture();try{
  await categories(db);
  const p=await parse('exp badminton food 210 cash');assert.equal(p.account_id,cash);assert.equal(p.description,'badminton');assert.equal(p.amount,'210.00');assert.deepEqual(p.tag_ids,[food]);assert.equal(p.category_id,sports);assert.equal(p.date,'2026-10-07');
  const c=await parse('exp SYNTHETIC SHOP 12.30 2026-01-02 category:Sports RCBC');assert.equal(c.account_id,card);assert.equal(c.date,'2026-01-02');assert.equal(c.amount,'12.30');
  assert.equal((await parse('exp lunch 210')).error,'account_required');
  assert.equal((await parse('exp lunch 210 Other Bank')).error,'account_required');
  for(const text of ['exp lunch 0 cash','exp lunch 1.234 cash','exp lunch 1,200 cash','exp lunch 210 99 cash','exp lunch 210 2026-02-30 cash','exp lunch 210 yesterday cash','exp refund 210 cash','exp repayment 210 cash','exp OTP 123456 cash','exp lunch #missing 210 cash','exp lunch category:missing 210 cash'])assert.ok((await parse(text)).error,text);
  await db.exec(`insert into accounts(user_id,name,type) values('${owner}','RCBC Savings','bank');`);assert.equal((await parse('exp lunch 210 rcbc')).error,'account_ambiguous');
  assert.equal((await parse('exp lunch 210 RCBC Flex Visa')).account_id,card);
 }finally{await db.close();}
});
test('quick log preview, expense scope, audited commit, duplicate inbox, review and revocation',async()=>{
 const {db,key,invoke,count}=await fixture();try{
  await categories(db);
  const credential=(await key()).rows[0].r;
  await db.exec("set role anon;select set_config('request.jwt.claim.sub','',false)");
  await assert.rejects(db.exec('select * from quick_log_credentials'),/permission denied/);
  await assert.rejects(db.exec('select * from quick_log_inbox'),/permission denied/);
  await assert.rejects(db.query('select finance_private.parse_quick_log($1,$2::uuid,$3::date)',['exp lunch 210 cash',owner,'2026-10-07']),/permission denied/);
  const text='exp synthetic badminton food 210 cash',id=randomUUID(),p=await invoke(text,'preview',id);
  assert.equal(p.persisted,false);assert.deepEqual(p.summary,{account:'Cash',category:'Sports',tags:['Food']});assert.equal((await invoke(text,'commit',id,String(p.date),'0'.repeat(64))).error,'preview_required');
  const saved=await invoke(text,'commit',id,String(p.date),String(p.digest));assert.equal(saved.persisted,true);assert.equal(saved.status,'recorded');
  assert.equal((await db.query<{uid:string|null}>('select auth.uid() uid')).rows[0].uid,null);
  assert.equal((await invoke(text,'commit',id,String(p.date),String(p.digest))).transaction_id,saved.transaction_id);
  assert.equal((await invoke('exp different 210 cash','commit',id,String(p.date),String(p.digest))).error,'idempotency_conflict');
  const p2=await invoke(text),held=await invoke(text,'commit',String(p2.request_id),String(p2.date),String(p2.digest));assert.equal(held.status,'needs_review');assert.equal(held.persisted,false);
  await db.exec('reset role');assert.equal(await count('transactions'),1);assert.equal(await count('financial_audit'),1);assert.equal(await count('quick_log_inbox'),1);
  await db.exec(`select set_config('request.jwt.claim.sub','${other}',false);set role authenticated`);assert.equal(await count('quick_log_inbox'),0);
  await assert.rejects(db.query('select review_quick_log($1::uuid,1,$2,true)',[held.id,'record']),/unavailable/);
  await db.exec(`reset role;select set_config('request.jwt.claim.sub','${owner}',false);set role authenticated`);
  await assert.rejects(db.query('select review_quick_log($1::uuid,1,$2,false)',[held.id,'record']),/separate expense/);
  const reviewed=(await db.query<{r:{transaction_id:string}}>('select review_quick_log($1::uuid,1,$2,true) r',[held.id,'record'])).rows[0].r;assert.ok(reviewed.transaction_id);
  await db.query('select review_quick_log($1::uuid,1,$2,true)',[held.id,'record']);assert.equal(await count('transactions'),2);
  await db.query('select manage_quick_log_credential($1,$2::jsonb)',['revoke',JSON.stringify({id:credential.id})]);
  await db.exec("set role anon;select set_config('request.jwt.claim.sub','',false)");assert.equal((await invoke(text,'commit',id,String(p.date),String(p.digest))).error,'unauthorized');
  assert.equal((await invoke(text,'preview',randomUUID(),null,null,'ft_sms_'+'a'.repeat(64))).error,'unauthorized');
 }finally{await db.close();}
});
test('new migrations are repeatable and public roles cannot reach private save or tables',async()=>{
 const {db,count}=await fixture();try{
  for(const name of migrations.slice(-3))await db.exec(await readFile(`supabase/migrations/${name}.sql`,'utf8'));
  assert.equal(await count('transactions'),0);
  const result=await db.query<{enabled:boolean;rls:boolean}>(`select has_function_privilege('anon','finance_private.save_expense(uuid,uuid,jsonb)','execute') enabled,relrowsecurity rls from pg_class where oid='quick_log_inbox'::regclass`);
  assert.equal(result.rows[0].enabled,false);assert.equal(result.rows[0].rls,true);
  const body=await db.query<{enabled:boolean}>(`select has_function_privilege('anon','finance_private.quick_log_body(uuid,uuid,text,text,date,text)','execute') enabled`);
  assert.equal(body.rows[0].enabled,false);
 }finally{await db.close();}
});
test('quick-log HTTP rejects wrong scope, unknown fields, size and invalid receipts; redacts errors',async()=>{
 let calls=0;const id=randomUUID();const request=(body:unknown,key=token)=>new Request('https://tracker.example/api/v1/quick-log',{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${key}`,'Idempotency-Key':id},body:JSON.stringify(body)});
 const invoke=async()=>{calls++;return {data:{error:'account_required'},error:null};};
 assert.equal((await handleQuickLog(request({text:'exp lunch 210',action:'preview'}),invoke)).status,422);
 assert.equal((await handleQuickLog(request({text:'exp lunch 210 cash',action:'preview'},'ft_sms_'+'a'.repeat(64)),invoke)).status,401);
 assert.equal((await handleQuickLog(request({text:'exp lunch 210 cash',action:'commit'}),invoke)).status,400);
 assert.equal((await handleQuickLog(request({text:'a'.repeat(10000),action:'preview'}),invoke)).status,413);
 assert.equal((await handleQuickLog(request({text:'exp lunch 210 cash',action:'preview',owner}),invoke)).status,400);
 assert.equal(calls,1);
 const bad=await handleQuickLog(request({text:'exp lunch 210 cash',action:'preview'}),async()=>({data:null,error:{message:'SENSITIVE SQL'}}));assert.equal(bad.status,503);assert.ok(!(await bad.text()).includes('SENSITIVE'));
 const impossible=await handleQuickLog(request({text:'exp lunch 210 cash',action:'commit',date:'2026-10-07',digest:'a'.repeat(64)}),async()=>({data:{id,status:'recorded',persisted:true,duplicate:false},error:null}));assert.equal(impossible.status,503);
});

const sports='40000000-0000-4000-8000-000000000001',dining='40000000-0000-4000-8000-000000000002';
async function categories(db:PGlite){
 await db.query("insert into categories(id,user_id,name,type) values($1,$2,'Sports','expense'),($3,$2,'Food & Dining','expense')",[sports,owner,dining]);
}
async function remember(db:PGlite,values:{account?:string;category?:string|null;user?:string;review?:string;attribution?:string;description?:string;tags?:string[];date?:string}={}){
 return (await db.query<{id:string}>(`insert into transactions(user_id,account_id,category_id,type,amount,description,date,report_month,attribution,review_status,personal_amount,tag_ids)
 values($1,$2,$3,'expense',250,$4,$5::date,to_char($5::date,'YYYY-MM'),$6,$7,250,$8) returning id`,
 [values.user??owner,values.account??cash,values.category??null,values.description??'Badminton queue',values.date??'2026-10-07',values.attribution??'personal',values.review??'reviewed',values.tags??[]])).rows[0].id;
}

test('conversational amounts, Manila date defaults and obvious existing categories preserve exact values',async()=>{
 const {db,parse}=await fixture();try{
  await categories(db);
  for(const phrase of ['Badminton queue 250pesos Cash','Badminton queue PHP250 Cash','Badminton queue ₱250 Cash','Badminton queue 250 pesos Cash','Badminton queue PHP 250 Cash','Badminton queue ₱ 250 Cash']){
   const p=await parse(phrase);assert.equal(p.amount,'250.00',phrase);assert.equal(p.description,'Badminton queue');assert.equal(p.account_id,cash);assert.equal(p.category_id,sports);assert.equal(p.date,'2026-10-07');assert.equal(p.report_month,'2026-10');
  }
  assert.equal((await parse('Coffee 12.30pesos cash')).category_id,dining);
  assert.equal((await parse('Dog food 250pesos category:Sports cash')).description,'Dog food');
  assert.equal((await parse('Badminton queue 250 category:"Food & Dining" cash')).category_id,dining);
  assert.equal((await parse('Badminton queue 250pesos')).error,'account_required');
  for(const phrase of ['Badminton queue 0pesos Cash','Badminton queue -250pesos Cash','Badminton queue 1.234pesos Cash','Badminton queue 250pesos 300 Cash','Badminton queue 1,250pesos Cash','transfer 250pesos Cash','salary 250pesos Cash','Badminton queue 250pesos yesterday Cash','Badminton queue 250pesos 2026-02-30 Cash','Badminton queue 250pesos category:"Sports" category:"Food & Dining" Cash'])assert.ok((await parse(phrase)).error,phrase);
  assert.equal((await parse('Badminton queue USD 250 Cash')).error,'currency_not_supported');
  await db.exec(`update accounts set is_archived=true where id='${card}'`);
  assert.equal((await parse('Badminton queue 250pesos')).account_id,cash);
  assert.equal((await parse('Badminton queue 250pesos Other Bank')).error,'account_required');
  await db.query("insert into categories(user_id,name,type) values($1,'Fitness','expense')",[owner]);
  assert.equal((await parse('Badminton queue 250pesos')).error,'category_ambiguous');
 }finally{await db.close();}
});

test('learning uses only the owner’s reviewed matching expenses, with explicit overrides and ambiguity checks',async()=>{
 const {db,parse}=await fixture();try{
  await categories(db);
  await remember(db,{user:other,account:foreign});
  await remember(db,{review:'pending'});
  await remember(db,{attribution:'shared'});
  await remember(db,{date:'2025-01-01'});
  assert.equal((await parse('Badminton queue 300pesos')).error,'account_required');
  const learnedId=await remember(db,{category:sports,tags:[food],description:'  BADMINTON   queue  '});
  const learned=await parse('badminton queue 300pesos');assert.equal(learned.amount,'300.00');assert.equal(learned.account_id,cash);assert.equal(learned.category_id,sports);assert.deepEqual(learned.tag_ids,[food]);
  assert.equal((await parse('badminton queue')).error,'amount_required');
  assert.equal((await parse('Badminton 300pesos')).error,'account_required');
  assert.equal((await parse('badminton queue 300pesos Other Bank')).error,'account_required');
  assert.equal((await parse('badminton queue 300pesos category:"Food & Dining" cash')).category_id,dining);
  const conflict=await remember(db,{account:card,category:sports});
  assert.equal((await parse('Badminton queue 300pesos')).error,'account_ambiguous');
  assert.equal((await parse('Badminton queue 300pesos cash')).account_id,cash);
  await db.query('delete from transactions where id=$1',[conflict]);
  const categoryConflict=await remember(db,{category:dining});
  assert.equal((await parse('Badminton queue 300pesos')).error,'category_ambiguous');
  await db.query('delete from transactions where id=$1',[categoryConflict]);
  assert.equal((await parse('Badminton queue 300pesos')).category_id,sports);
  await db.query('delete from transactions where id=$1',[learnedId]);
  assert.equal((await parse('Badminton queue 300pesos')).error,'account_required');
 }finally{await db.close();}
});

test('successful saves teach future shorthand, previews do not teach, and changed defaults invalidate a preview',async()=>{
 const {db,key,invoke,count}=await fixture();try{
  await categories(db);await key();
  const firstText='Badminton queue 250pesos cash';
  const first=await invoke(firstText);
  assert.equal((await invoke('Badminton queue 300pesos')).error,'account_required');
  assert.equal(await count('transactions'),0);
  const saved=await invoke(firstText,'commit',String(first.request_id),String(first.date),String(first.digest));assert.equal(saved.status,'recorded');
  const nextText='Badminton queue 300pesos';
  const next=await invoke(nextText);assert.equal((next.entry as {account_id:string}).account_id,cash);assert.deepEqual(next.summary,{account:'Cash',category:'Sports',tags:[]});
  await db.query('update transactions set category_id=$1 where id=$2',[dining,saved.transaction_id]);
  assert.equal((await invoke(nextText,'commit',String(next.request_id),String(next.date),String(next.digest))).error,'preview_required');assert.equal(await count('transactions'),1);
  const refreshed=await invoke(nextText);assert.deepEqual(refreshed.summary,{account:'Cash',category:'Food & Dining',tags:[]});
  const second=await invoke(nextText,'commit',String(refreshed.request_id),String(refreshed.date),String(refreshed.digest));assert.equal(second.status,'recorded');assert.equal(await count('transactions'),2);
  assert.equal((await invoke(nextText,'commit',String(refreshed.request_id),String(refreshed.date),String(refreshed.digest))).transaction_id,second.transaction_id);assert.equal(await count('transactions'),2);
 }finally{await db.close();}
});

test('ChatGPT Actions carry a server-issued retry object through the authenticated audited save and duplicate review',async()=>{
 const {db,count}=await fixture();try{
  await categories(db);await mintApiKey(db);await db.exec(`update accounts set is_archived=true where id='${card}';set role anon;select set_config('request.jwt.claim.sub','',false)`);
  const forward=apiForward(db);
  const request=(action:'preview'|'commit',body:unknown,key=apiKey)=>new Request(`https://tracker.example/api/v1/chatgpt/${action}`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify(body)});
  const text='Badminton queue 250pesos';
  const response=await handleChatGptQuickLog(request('preview',{text}),'preview',forward);assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');
  const preview=await response.json();assert.equal(preview.persisted,false);assert.equal(preview.entry.amount,'250.00');assert.equal(preview.entry.date,(await db.query<{today:string}>("select ((now() at time zone 'Asia/Manila')::date)::text today")).rows[0].today);
  assert.deepEqual(preview.retry,{request_id:preview.request_id,text,date:preview.date,digest:preview.digest});
  const send=()=>handleChatGptQuickLog(request('commit',preview.retry),'commit',forward);
  const saved=await send();assert.equal(saved.status,201);const receipt=await saved.json();assert.equal(receipt.status,'recorded');assert.equal(receipt.persisted,true);assert.ok(receipt.transaction_id);
  const retried=await send();assert.equal(retried.status,200);const replay=await retried.json();assert.equal(replay.transaction_id,receipt.transaction_id);assert.equal(replay.id,receipt.id);assert.equal(replay.duplicate,true);
  assert.equal((await handleChatGptQuickLog(request('commit',{...preview.retry,text:'Different 250pesos'}),'commit',forward)).status,409);
  const again=await (await handleChatGptQuickLog(request('preview',{text}),'preview',forward)).json();
  const held=await (await handleChatGptQuickLog(request('commit',again.retry),'commit',forward)).json();assert.equal(held.status,'needs_review');assert.equal(held.persisted,false);
  // Other credential types never authenticate these endpoints.
  for(const other of ['ft_sms_'+'a'.repeat(64),token])assert.equal((await handleChatGptQuickLog(request('preview',{text},other),'preview',forward)).status,401);
  await db.exec('reset role');assert.equal(await count('transactions'),1);assert.equal(await count('financial_audit'),1);assert.equal(await count('quick_log_inbox'),1);
 }finally{await db.close();}
});

test('ChatGPT boundary rejects missing keys, unknown fields, missing retry data, excessive bodies and foreign origins',async()=>{
 const request=(body:unknown,origin?:string,key:string|null=apiKey)=>new Request('https://tracker.example/api/v1/chatgpt/preview',{method:'POST',headers:{'Content-Type':'application/json',...(key?{Authorization:`Bearer ${key}`}:{}),...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});
 let calls=0;const forward=(req:Request)=>handleQuickLog(req,async()=>{calls++;return {data:null,error:true};},API_KEY_BEARER);
 const missing=await handleChatGptQuickLog(request({text:'Badminton queue 250pesos'},undefined,null),'preview',forward);
 assert.equal(missing.status,401);assert.equal(missing.headers.get('www-authenticate'),'Bearer');
 assert.equal((await handleChatGptQuickLog(request({text:'Badminton queue 250pesos'},undefined,'invalid'),'preview',forward)).status,401);
 assert.equal((await handleChatGptQuickLog(request({text:'Badminton queue 250pesos',owner}),'preview',forward)).status,400);
 assert.equal((await handleChatGptQuickLog(request({text:'Badminton queue 250pesos'}),'commit',forward)).status,400);
 assert.equal((await handleChatGptQuickLog(request({text:'a'.repeat(5000)}),'preview',forward)).status,413);
 assert.equal((await handleChatGptQuickLog(request({text:'Badminton queue 250pesos'},'https://attacker.example'),'preview',forward)).status,403);
 assert.equal(calls,0);
});

test('The API key owner decides the ledger; read keys preview but cannot commit',async()=>{
 const {db,count}=await fixture();try{
  await categories(db);
  const readKey='ft_key_'+'f'.repeat(64),otherKey='ft_key_'+'9'.repeat(64);
  await mintApiKey(db);await mintApiKey(db,'read',readKey);await mintApiKey(db,'write',otherKey,other);
  await db.query("insert into categories(user_id,name,type) values($1,'Sports','expense')",[other]);
  await db.exec("set role anon;select set_config('request.jwt.claim.sub','',false)");
  const forward=apiForward(db);
  const request=(action:'preview'|'commit',body:unknown,key=apiKey)=>new Request(`https://tracker.example/api/v1/chatgpt/${action}`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify(body)});
  const body={text:'Synthetic Dot test 12.30 category:Sports Cash'};
  // The other owner's key resolves against the other owner's accounts only (no Cash there).
  const theirs=await handleChatGptQuickLog(request('preview',body,otherKey),'preview',forward);
  assert.equal(theirs.status,422);assert.deepEqual(await theirs.json(),{error:'account_required'});
  // A read key previews for its owner but cannot commit; nothing is written.
  const readPreview=await (await handleChatGptQuickLog(request('preview',body,readKey),'preview',forward)).json();
  assert.equal(readPreview.entry.account_id,cash);
  const denied=await handleChatGptQuickLog(request('commit',readPreview.retry,readKey),'commit',forward);
  assert.equal(denied.status,403);assert.deepEqual(await denied.json(),{error:'write_scope_required'});
  // A write key's retry object cannot be replayed under another owner's key for this owner's account.
  const preview=await (await handleChatGptQuickLog(request('preview',body),'preview',forward)).json();
  assert.equal((await handleChatGptQuickLog(request('commit',preview.retry,otherKey),'commit',forward)).status,422);
  const send=()=>handleChatGptQuickLog(request('commit',preview.retry),'commit',forward);
  const saved=await send();assert.equal(saved.status,201);const receipt=await saved.json();assert.equal(receipt.persisted,true);assert.ok(receipt.transaction_id);
  const retried=await send();assert.equal(retried.status,200);assert.equal((await retried.json()).transaction_id,receipt.transaction_id);
  await db.exec('reset role');assert.equal(await count('transactions'),1);assert.equal(await count('financial_audit'),1);
  assert.equal((await db.query<{user_id:string}>('select user_id from transactions')).rows[0].user_id,owner);
  // Revoked keys stop working.
  await db.query("update api_keys set revoked_at=now()");
  assert.equal((await handleChatGptQuickLog(request('preview',body),'preview',forward)).status,401);
 }finally{await db.close();}
});

test('quick-log requires a category and parses explicit Manila times without learning or inventing a time',async()=>{
 const {db,parse,count}=await fixture();try{
  await categories(db);
  assert.equal((await parse('Unknown merchant 25 cash')).error,'category_required');
  await remember(db,{description:'Legacy expense',category:null});
  assert.equal((await parse('Legacy expense 25 cash')).error,'category_required');
  for(const suffix of ['14:35','time:14:35','00:00','23:59:59']){
   const p=await parse(`Lunch 25 ${suffix} cash`);
   assert.equal(p.time,suffix.replace('time:',''));assert.equal(p.category_id,dining);assert.equal(p.description,'Lunch');
  }
  assert.equal((await parse('Lunch 25 cash time:14:35')).time,'14:35');
  assert.equal((await parse('Lunch 25 cash')).time,null);
  for(const time of ['24:00','12:60','9:30','12:00:60','time:noon'])assert.equal((await parse(`Lunch 25 ${time} cash`)).error,'invalid_time',time);
  assert.equal((await parse('Lunch 25 12:00 time:12:00 cash')).error,'time_ambiguous');
  assert.equal((await parse('Legacy expense 25 category:Sports cash')).category_id,sports);
  assert.equal(await count('transactions'),1);
 }finally{await db.close();}
});

test('HTTP preview rejects a stale uncategorized parser result before commit',async()=>{
 const {db,key,invoke}=await fixture();try{
  await categories(db);await key();
  const p=await invoke('Lunch 25 cash');
  const request=new Request('https://tracker.example/api/v1/quick-log',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'Idempotency-Key':randomUUID()},body:JSON.stringify({text:'Lunch 25 cash',action:'preview'})});
  const response=await handleQuickLog(request,async()=>({data:{...p,entry:{...(p.entry as object),category_id:null}},error:null}));
  assert.equal(response.status,422);assert.deepEqual(await response.json(),{error:'category_required'});
 }finally{await db.close();}
});

test('Dot time survives preview, commit, audit and retry; changing it invalidates the digest',async()=>{
 const {db,count}=await fixture();try{
  await categories(db);await mintApiKey(db);
  const forward=apiForward(db);
  const call=(action:'preview'|'commit',body:unknown)=>handleChatGptQuickLog(new Request(`https://tracker.example/api/v1/chatgpt/${action}`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${apiKey}`},body:JSON.stringify(body)}),action,forward);
  const missing=await call('preview',{text:'Unknown merchant 25 cash'});assert.equal(missing.status,422);assert.deepEqual(await missing.json(),{error:'category_required'});
  assert.equal((await call('preview',{text:'Lunch 25 cash',time:'25:00'})).status,400);
  const response=await call('preview',{text:'Lunch 25 cash',time:'14:35'});assert.equal(response.status,200);
  const p=await response.json();assert.equal(p.entry.time,'14:35');assert.equal(p.retry.time,'14:35');assert.equal(p.entry.category_id,dining);assert.equal(await count('transactions'),0);
  const changed=await call('commit',{...p.retry,time:'14:36'});assert.equal(changed.status,409);assert.deepEqual(await changed.json(),{error:'preview_required'});
  const removed=await call('commit',{request_id:p.retry.request_id,text:p.retry.text,date:p.retry.date,digest:p.retry.digest});assert.equal(removed.status,409);
  const saved=await call('commit',p.retry);assert.equal(saved.status,201);const receipt=await saved.json();assert.equal(receipt.persisted,true);
  const retry=await call('commit',p.retry);assert.equal(retry.status,200);assert.equal((await retry.json()).transaction_id,receipt.transaction_id);
  const row=(await db.query<{time:string;category_id:string}>("select time::text,category_id from transactions where id=$1",[receipt.transaction_id])).rows[0];assert.equal(row.time,'14:35:00');assert.equal(row.category_id,dining);
  assert.equal((await db.query<{time:string}>("select after_row->>'time' as time from financial_audit where transaction_id=$1",[receipt.transaction_id])).rows[0].time,'14:35:00');
  assert.equal(await count('transactions'),1);
 }finally{await db.close();}
});

test('quoted merchant descriptions preserve branch numbers through preview, commit and replay',async()=>{
 const {db,key,parse,invoke,count}=await fixture();try{
  await categories(db);await key();
  const text='description:"WORKPLACE CAFE RAMOS 2" 655.00 2026-10-11 category:"Food & Dining" RCBC Flex Visa time:18:14';
  const parsed=await parse(text);
  assert.equal(parsed.description,'WORKPLACE CAFE RAMOS 2');assert.equal(parsed.amount,'655.00');assert.equal(parsed.time,'18:14');assert.equal(parsed.account_id,card);
  assert.equal((await parse('WORKPLACE CAFE RAMOS 2 655.00 2026-10-11 category:"Food & Dining" RCBC Flex Visa')).error,'amount_ambiguous');
  for(const bad of ['description:"A" description:"B" 655 category:Sports cash','description:"A" extra 655 category:Sports cash','description:"" 655 category:Sports cash','description:"A" 655 2 category:Sports cash'])assert.ok((await parse(bad)).error,bad);
  const id=randomUUID(),preview=await invoke(text,'preview',id);
  assert.equal(preview.persisted,false);
  const saved=await invoke(text,'commit',id,String(preview.date),String(preview.digest));
  assert.equal(saved.persisted,true);assert.equal(saved.status,'recorded');
  const replay=await invoke(text,'commit',id,String(preview.date),String(preview.digest));
  assert.equal(replay.transaction_id,saved.transaction_id);assert.equal(await count('transactions'),1);
 }finally{await db.close();}
});

test('signed-in preview uses the shared parser for the session owner only and writes nothing',async()=>{
 const {db,count}=await fixture();try{
  await categories(db);
  await db.exec(`set role authenticated;select set_config('request.jwt.claim.sub','${owner}',false)`);
  const preview=async(text:string)=>(await db.query<{r:Record<string,unknown>}>('select preview_quick_log($1) r',[text])).rows[0].r;
  const p=await preview('Lunch 250 Cash');
  assert.equal(p.amount,'250.00');assert.equal(p.account_id,cash);assert.equal(p.category_id,dining);assert.equal(p.type,'expense');
  assert.equal((await preview('Lunch 250 Other Bank')).error!==undefined,true,'foreign accounts are not resolved');
  assert.equal((await preview('')).error,'invalid_input');
  await db.exec(`select set_config('request.jwt.claim.sub','',false)`);
  assert.equal((await preview('Lunch 250 Cash')).error,'unauthorized');
  await db.exec('set role anon');
  await assert.rejects(db.query('select preview_quick_log($1)',['Lunch 250 Cash']),/permission denied/);
  await db.exec('reset role');assert.equal(await count('transactions'),0);
 }finally{await db.close();}
});
