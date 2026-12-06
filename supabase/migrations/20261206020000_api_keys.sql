-- App API keys: owner-bound, revocable, scoped (read/write) bearer keys that
-- work for remote MCP, the REST API (/api/v1/app) and the expense shorthand
-- endpoints (/api/v1/chatgpt). Explicit activation approval required.
-- Creates no keys and no financial entries. Only SHA-256 hashes are stored.
-- The key alone selects the owner; no function here reads an owner or user id
-- from caller arguments. Ledger writes go through the existing
-- commit_financial_operation (idempotency, owner checks, revisions, audit,
-- atomic rollback) exactly like the signed-in app, and expense shorthand goes
-- through the same quick-log body as submit_quick_log.
begin;
create table if not exists public.api_keys (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id),
 label text not null check(length(label) between 1 and 60), scope text not null check(scope in ('read','write')),
 key_hash text not null unique check(key_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '90 days', revoked_at timestamptz,
 minute_start timestamptz not null default now(), minute_count integer not null default 0,
 day_start date not null default current_date, day_count integer not null default 0, last_used_at timestamptz
);
alter table public.api_keys enable row level security;
revoke all on public.api_keys from public,anon,authenticated,service_role;
create index if not exists api_keys_owner on public.api_keys(user_id,created_at);

-- Signed-in owner lists, creates (hash only) and revokes their own keys.
create or replace function public.manage_api_key(p_action text,p_values jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); target public.api_keys; result jsonb;
begin
 if actor is null then raise exception 'Authentication required' using errcode='28000'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
 if p_action='list' then
  select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'label',k.label,'scope',k.scope,'expires_at',k.expires_at,'revoked_at',k.revoked_at,'last_used_at',k.last_used_at) order by k.created_at desc),'[]') into result
   from public.api_keys k where k.user_id=actor;
  return result;
 elsif p_action='create' then
  if jsonb_typeof(p_values) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_values) k where k not in ('label','scope','key_hash'))
   or coalesce(p_values->>'key_hash','') !~ '^[a-f0-9]{64}$' or coalesce(p_values->>'scope','') not in ('read','write')
   or length(trim(coalesce(p_values->>'label',''))) not between 1 and 60 then raise exception 'Invalid key settings'; end if;
  if (select count(*) from public.api_keys k where k.user_id=actor and k.revoked_at is null and k.expires_at>now())>=5 then raise exception 'Revoke an unused key before creating another'; end if;
  insert into public.api_keys(user_id,label,scope,key_hash) values(actor,trim(p_values->>'label'),p_values->>'scope',p_values->>'key_hash') returning * into target;
  return jsonb_build_object('id',target.id,'scope',target.scope,'expires_at',target.expires_at);
 elsif p_action='revoke' then
  update public.api_keys k set revoked_at=coalesce(k.revoked_at,now()) where k.id=(p_values->>'id')::uuid and k.user_id=actor returning * into target;
  if not found then raise exception 'Key unavailable'; end if;
  return jsonb_build_object('revoked',target.id);
 end if;
 raise exception 'Unsupported key action';
end $$;
revoke all on function public.manage_api_key(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.manage_api_key(text,jsonb) to authenticated;

-- Idempotency receipts for expense shorthand saved with an API key.
create table if not exists finance_private.api_quick_log_requests (
 key_id uuid not null references public.api_keys(id), request_id uuid not null,
 payload_hash text not null, result jsonb not null, created_at timestamptz not null default now(), primary key(key_id,request_id)
);
revoke all on finance_private.api_quick_log_requests from public,anon,authenticated,service_role;

-- The owner-based quick-log body, factored unchanged out of submit_quick_log:
-- parse (learned defaults), preview with digest, date+digest binding, possible
-- duplicate -> quick_log_inbox needs_review, else the audited save_expense.
-- Callers own key checks, rate limits and idempotency receipts.
create or replace function finance_private.quick_log_body(p_owner uuid,p_request_id uuid,p_text text,p_action text,p_date date,p_digest text) returns jsonb
language plpgsql set search_path='' as $$
declare parsed_entry jsonb; digest text; result jsonb; saved jsonb; possible boolean; receipt_id uuid;
begin
 parsed_entry:=finance_private.parse_quick_log(p_text,p_owner,coalesce(p_date,(now() at time zone 'Asia/Manila')::date));
 if parsed_entry ? 'error' then return parsed_entry; end if;
 digest:=encode(sha256(convert_to(parsed_entry::text,'UTF8')),'hex');
 if p_action='preview' then return jsonb_build_object('request_id',p_request_id,'entry',parsed_entry,'summary',jsonb_build_object('account',(select a.name from public.accounts a where a.id=(parsed_entry->>'account_id')::uuid and a.user_id=p_owner),'category',(select c.name from public.categories c where c.id=(parsed_entry->>'category_id')::uuid and c.user_id=p_owner),'tags',coalesce((select jsonb_agg(t.name order by t.name) from public.tags t where t.user_id=p_owner and t.id in (select value::uuid from jsonb_array_elements_text(parsed_entry->'tag_ids'))),'[]'::jsonb)),'date',parsed_entry->>'date','digest',digest,'persisted',false); end if;
 if p_date is null or p_digest is distinct from digest then return jsonb_build_object('error','preview_required'); end if;
 possible:=exists(select 1 from public.transactions t where t.user_id=p_owner and t.account_id=(parsed_entry->>'account_id')::uuid and t.type='expense' and t.amount=(parsed_entry->>'amount')::numeric and t.date=(parsed_entry->>'date')::date and lower(trim(t.description))=lower(parsed_entry->>'description'))
  or exists(select 1 from public.quick_log_inbox i where i.user_id=p_owner and i.state<>'dismissed' and i.entry->>'account_id'=parsed_entry->>'account_id' and i.entry->>'date'=parsed_entry->>'date' and i.entry->>'amount'=parsed_entry->>'amount' and lower(i.entry->>'description')=lower(parsed_entry->>'description'))
  or exists(select 1 from public.card_sms_inbox i where i.user_id=p_owner and i.account_id=(parsed_entry->>'account_id')::uuid and i.state<>'dismissed' and i.amount=(parsed_entry->>'amount')::numeric and lower(i.merchant)=lower(parsed_entry->>'description') and (i.transaction_date is null or i.transaction_date=(parsed_entry->>'date')::date));
 receipt_id:=gen_random_uuid();
 if possible then
  if (select count(*) from public.quick_log_inbox i where i.user_id=p_owner and i.state='needs_review')>=500 then return jsonb_build_object('error','inbox_full'); end if;
  insert into public.quick_log_inbox(id,user_id,entry,state) values(receipt_id,p_owner,parsed_entry,'needs_review');
  result:=jsonb_build_object('id',receipt_id,'status','needs_review','persisted',false,'duplicate',false);
 else
  saved:=finance_private.save_expense(p_owner,receipt_id,parsed_entry);
  result:=jsonb_build_object('id',receipt_id,'status','recorded','transaction_id',saved->0->>'id','persisted',true,'duplicate',false);
 end if;
 return result;
end $$;
revoke all on function finance_private.quick_log_body(uuid,uuid,text,text,date,text) from public,anon,authenticated,service_role;

-- ft_quick_ keys keep their exact behaviour; only the body moved.
create or replace function public.submit_quick_log(p_token text,p_request_id uuid,p_text text,p_action text,p_date date default null,p_digest text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare credential public.quick_log_credentials; prior public.quick_log_requests; payload_hash text; result jsonb;
begin
 if p_token is null or p_token !~ '^ft_quick_[a-f0-9]{64}$' then return jsonb_build_object('error','unauthorized'); end if;
 select * into credential from public.quick_log_credentials c where c.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 if not found then return jsonb_build_object('error','unauthorized'); end if;
 perform pg_advisory_xact_lock(hashtextextended(credential.user_id::text,0));
 select * into credential from public.quick_log_credentials c where c.id=credential.id for update;
 if credential.revoked_at is not null or credential.expires_at<=now() then return jsonb_build_object('error','unauthorized'); end if;
 if p_request_id is null or (p_action is null or p_action not in ('preview','commit')) or p_text is null or octet_length(p_text)>1000 then return jsonb_build_object('error','invalid_input'); end if;
 payload_hash:=encode(sha256(convert_to(jsonb_build_array(p_text,p_date,p_digest)::text,'UTF8')),'hex');
 if p_action='commit' then
  select * into prior from public.quick_log_requests r where r.credential_id=credential.id and r.request_id=p_request_id;
  if found then
   if prior.payload_hash<>payload_hash then return jsonb_build_object('error','idempotency_conflict'); end if;
   return prior.result||jsonb_build_object('duplicate',true);
  end if;
 end if;
 if credential.minute_start<date_trunc('minute',now()) then credential.minute_count:=0; end if;
 if credential.day_start<>(now() at time zone 'UTC')::date then credential.day_count:=0; end if;
 if credential.minute_count>=20 or credential.day_count>=200 then return jsonb_build_object('error','rate_limited'); end if;
 update public.quick_log_credentials c set minute_start=date_trunc('minute',now()),minute_count=credential.minute_count+1,day_start=(now() at time zone 'UTC')::date,day_count=credential.day_count+1,last_used_at=now() where c.id=credential.id;
 result:=finance_private.quick_log_body(credential.user_id,p_request_id,p_text,p_action,p_date,p_digest);
 if p_action='commit' and not result ? 'error' then
  insert into public.quick_log_requests(credential_id,request_id,payload_hash,result) values(credential.id,p_request_id,payload_hash,result);
 end if;
 return result;
end $$;
revoke all on function public.submit_quick_log(text,uuid,text,text,date,text) from public,anon,authenticated,service_role;
grant execute on function public.submit_quick_log(text,uuid,text,text,date,text) to anon;

-- One entry point for every API-key route (anon key, no session).
-- Resolves the owner from the key hash, checks revocation, expiry, scope and a
-- per-key rate limit, then:
--  * reads: narrow owner-filtered queries mirroring /api/finance GET (the
--    explicit user_id filter is the owner boundary, as in the cookie path);
--  * commit: binds the owner's JWT claims for this call only and runs the
--    existing commit_financial_operation, then restores the prior claims.
-- Domain/auth failures return {"error":code}; successes wrap data in "result".
create or replace function public.api_request(p_key text,p_action text,p_args jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare k public.api_keys; v_owner uuid; v_month text; v_target uuid; result jsonb;
 prior_sub text; prior_claims text; v_request uuid; v_text text; v_date date; v_digest text; v_hash text; prior finance_private.api_quick_log_requests;
begin
 if p_key is null or p_key !~ '^ft_key_[a-f0-9]{64}$' then return jsonb_build_object('error','unauthorized'); end if;
 select * into k from public.api_keys c where c.key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex');
 if not found then return jsonb_build_object('error','unauthorized'); end if;
 perform pg_advisory_xact_lock(hashtextextended(k.user_id::text,0));
 select * into k from public.api_keys c where c.id=k.id for update;
 if k.revoked_at is not null or k.expires_at<=now() then return jsonb_build_object('error','unauthorized'); end if;
-- Every call by a live key counts, including rejected ones.
 if k.minute_start<date_trunc('minute',now()) then k.minute_count:=0; end if;
 if k.day_start<>(now() at time zone 'UTC')::date then k.day_count:=0; end if;
 if k.minute_count>=120 or k.day_count>=3000 then return jsonb_build_object('error','rate_limited'); end if;
 update public.api_keys c set minute_start=date_trunc('minute',now()),minute_count=k.minute_count+1,
  day_start=(now() at time zone 'UTC')::date,day_count=k.day_count+1,last_used_at=now() where c.id=k.id;
 if p_action is null or p_action not in ('authenticate','context','search','report','audit','commit','expense_preview','expense_commit')
  or jsonb_typeof(coalesce(p_args,'null'::jsonb)) is distinct from 'object' then return jsonb_build_object('error','invalid_input'); end if;
 if p_action in ('commit','expense_commit') and k.scope<>'write' then return jsonb_build_object('error','write_scope_required'); end if;
 v_owner:=k.user_id;

 if p_action='authenticate' then return jsonb_build_object('result',jsonb_build_object('scope',k.scope)); end if;
 if p_action='context' then
  if p_args<>'{}'::jsonb then return jsonb_build_object('error','invalid_input'); end if;
  return jsonb_build_object('result',jsonb_build_object(
   'accounts',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at,a.id) from public.accounts a where a.user_id=v_owner),'[]'),
   'categories',coalesce((select jsonb_agg(to_jsonb(c) order by c.type,c.name) from public.categories c where c.user_id=v_owner),'[]'),
   'wallets',coalesce((select jsonb_agg(to_jsonb(w) order by w.created_at,w.id) from public.wallets w where w.user_id=v_owner),'[]'),
   'tags',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name) order by t.name)
     from (select x.id,x.name from public.tags x where x.user_id=v_owner order by x.name limit 501) t),'[]')));
 end if;
 if p_action in ('search','report') then
  v_month:=p_args->>'month';
  if v_month is null or v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' or (select count(*) from jsonb_object_keys(p_args))<>1 then return jsonb_build_object('error','invalid_input'); end if;
  if p_action='search' then
   return jsonb_build_object('result',coalesce((select jsonb_agg(to_jsonb(t)) from
    (select x.* from public.transactions x where x.user_id=v_owner and x.report_month=v_month order by x.date,x.id limit 1001) t),'[]'));
  end if;
  return jsonb_build_object('result',coalesce((select jsonb_agg(r.entry) from
   (select x.entry from public.finance_report_rows x where x.user_id=v_owner and x.report_month=v_month limit 1001) r),'[]'));
 end if;
 if p_action='audit' then
  if coalesce(p_args->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or (select count(*) from jsonb_object_keys(p_args))<>1 then return jsonb_build_object('error','invalid_input'); end if;
  v_target:=(p_args->>'id')::uuid;
  return jsonb_build_object('result',coalesce((select jsonb_agg(to_jsonb(a) order by a.id desc) from
   (select x.* from public.financial_audit x where x.user_id=v_owner and x.transaction_id=v_target order by x.id desc limit 25) a),'[]'));
 end if;

 if p_action in ('expense_preview','expense_commit') then
  -- Same contract as submit_quick_log, with the idempotency receipts namespaced
  -- by this API key. Returns the quick-log body's own JSON (no "result" wrapper).
  if exists(select 1 from jsonb_object_keys(p_args) x where x not in ('request_id','text','date','digest'))
   or coalesce(p_args->>'request_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or jsonb_typeof(p_args->'text') is distinct from 'string' or octet_length(p_args->>'text')>1000
   or coalesce(p_args->>'date','2000-01-01') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(p_args->>'digest','0') !~ '^([a-f0-9]{64}|0)$' then return jsonb_build_object('error','invalid_input'); end if;
  v_request:=(p_args->>'request_id')::uuid; v_text:=p_args->>'text'; v_digest:=p_args->>'digest';
  begin v_date:=(p_args->>'date')::date; exception when others then return jsonb_build_object('error','invalid_input'); end;
  v_hash:=encode(sha256(convert_to(jsonb_build_array(v_text,v_date,v_digest)::text,'UTF8')),'hex');
  if p_action='expense_commit' then
   select * into prior from finance_private.api_quick_log_requests r where r.key_id=k.id and r.request_id=v_request;
   if found then
    if prior.payload_hash<>v_hash then return jsonb_build_object('error','idempotency_conflict'); end if;
    return prior.result||jsonb_build_object('duplicate',true);
   end if;
  end if;
  begin
   result:=finance_private.quick_log_body(v_owner,v_request,v_text,case when p_action='expense_commit' then 'commit' else 'preview' end,v_date,v_digest);
  exception when others then
   -- The save rolled back to this savepoint; the rate-limit counters still commit.
   return jsonb_build_object('error','save_failed','code',sqlstate);
  end;
  if p_action='expense_commit' and not result ? 'error' then
   insert into finance_private.api_quick_log_requests(key_id,request_id,payload_hash,result) values(k.id,v_request,v_hash,result);
  end if;
  return result;
 end if;

 -- commit: write scope already checked. Validation, idempotency, owner checks,
 -- revisions and atomicity live in commit_financial_operation, which reads the
 -- owner from auth.uid(). Bind the claims for this call only.
 if coalesce(p_args->>'request_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or jsonb_typeof(p_args->'operation') is distinct from 'object' or (select count(*) from jsonb_object_keys(p_args))<>2 then return jsonb_build_object('error','invalid_input'); end if;
 prior_sub:=current_setting('request.jwt.claim.sub',true); prior_claims:=current_setting('request.jwt.claims',true);
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner)::text,true);
 -- A failed operation rolls back only this block (savepoint): no ledger rows,
 -- but the rate-limit counters above still commit, so failures are limited too.
 -- The message is returned only for P0001/40001, matching the cookie path.
 begin
  result:=public.commit_financial_operation((p_args->>'request_id')::uuid,p_args->'operation');
 exception when others then
  perform set_config('request.jwt.claim.sub',coalesce(prior_sub,''),true);perform set_config('request.jwt.claims',coalesce(prior_claims,''),true);
  return jsonb_build_object('error','operation_failed','code',sqlstate)||case when sqlstate in ('P0001','40001') then jsonb_build_object('message',left(sqlerrm,500)) else '{}'::jsonb end;
 end;
 perform set_config('request.jwt.claim.sub',coalesce(prior_sub,''),true);perform set_config('request.jwt.claims',coalesce(prior_claims,''),true);
 return jsonb_build_object('result',result);
end $$;
revoke all on function public.api_request(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.api_request(text,text,jsonb) to anon;
commit;
