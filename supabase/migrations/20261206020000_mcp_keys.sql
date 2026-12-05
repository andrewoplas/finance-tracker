-- Remote MCP keys: owner-bound, revocable, scoped bearer keys for an assistant.
-- Explicit activation approval required. Creates no keys and no financial entries.
-- Only SHA-256 hashes are stored. The key alone selects the owner; no function
-- here reads an owner or user id from caller arguments. Writes go through the
-- existing commit_financial_operation (idempotency, owner checks, revisions,
-- audit, atomic rollback) exactly like the signed-in app.
begin;
create table if not exists public.mcp_keys (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id),
 label text not null check(length(label) between 1 and 60), scope text not null check(scope in ('read','write')),
 key_hash text not null unique check(key_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '90 days', revoked_at timestamptz,
 minute_start timestamptz not null default now(), minute_count integer not null default 0,
 day_start date not null default current_date, day_count integer not null default 0, last_used_at timestamptz
);
alter table public.mcp_keys enable row level security;
revoke all on public.mcp_keys from public,anon,authenticated,service_role;
create index if not exists mcp_keys_owner on public.mcp_keys(user_id,created_at);

-- Signed-in owner lists, creates (hash only) and revokes their own keys.
create or replace function public.manage_mcp_key(p_action text,p_values jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); target public.mcp_keys; result jsonb;
begin
 if actor is null then raise exception 'Authentication required' using errcode='28000'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
 if p_action='list' then
  select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'label',k.label,'scope',k.scope,'expires_at',k.expires_at,'revoked_at',k.revoked_at,'last_used_at',k.last_used_at) order by k.created_at desc),'[]') into result
   from public.mcp_keys k where k.user_id=actor;
  return result;
 elsif p_action='create' then
  if jsonb_typeof(p_values) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_values) k where k not in ('label','scope','key_hash'))
   or coalesce(p_values->>'key_hash','') !~ '^[a-f0-9]{64}$' or coalesce(p_values->>'scope','') not in ('read','write')
   or length(trim(coalesce(p_values->>'label',''))) not between 1 and 60 then raise exception 'Invalid key settings'; end if;
  if (select count(*) from public.mcp_keys k where k.user_id=actor and k.revoked_at is null and k.expires_at>now())>=5 then raise exception 'Revoke an unused key before creating another'; end if;
  insert into public.mcp_keys(user_id,label,scope,key_hash) values(actor,trim(p_values->>'label'),p_values->>'scope',p_values->>'key_hash') returning * into target;
  return jsonb_build_object('id',target.id,'scope',target.scope,'expires_at',target.expires_at);
 elsif p_action='revoke' then
  update public.mcp_keys k set revoked_at=coalesce(k.revoked_at,now()) where k.id=(p_values->>'id')::uuid and k.user_id=actor returning * into target;
  if not found then raise exception 'Key unavailable'; end if;
  return jsonb_build_object('revoked',target.id);
 end if;
 raise exception 'Unsupported key action';
end $$;
revoke all on function public.manage_mcp_key(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.manage_mcp_key(text,jsonb) to authenticated;

-- One entry point for the remote MCP route (anon key, no session).
-- Resolves the owner from the key hash, checks revocation, expiry, scope and a
-- per-key rate limit, then:
--  * reads: narrow owner-filtered queries mirroring /api/finance GET (the
--    explicit user_id filter is the owner boundary, as in the cookie path);
--  * commit: binds the owner's JWT claims for this call only and runs the
--    existing commit_financial_operation, then restores the prior claims.
-- Domain/auth failures return {"error":code}; successes wrap data in "result".
create or replace function public.mcp_request(p_key text,p_action text,p_args jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare k public.mcp_keys; v_owner uuid; v_month text; v_target uuid; result jsonb;
 prior_sub text; prior_claims text;
begin
 if p_key is null or p_key !~ '^ft_mcp_[a-f0-9]{64}$' then return jsonb_build_object('error','unauthorized'); end if;
 select * into k from public.mcp_keys c where c.key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex');
 if not found then return jsonb_build_object('error','unauthorized'); end if;
 perform pg_advisory_xact_lock(hashtextextended(k.user_id::text,0));
 select * into k from public.mcp_keys c where c.id=k.id for update;
 if k.revoked_at is not null or k.expires_at<=now() then return jsonb_build_object('error','unauthorized'); end if;
-- Every call by a live key counts, including rejected ones.
 if k.minute_start<date_trunc('minute',now()) then k.minute_count:=0; end if;
 if k.day_start<>(now() at time zone 'UTC')::date then k.day_count:=0; end if;
 if k.minute_count>=120 or k.day_count>=3000 then return jsonb_build_object('error','rate_limited'); end if;
 update public.mcp_keys c set minute_start=date_trunc('minute',now()),minute_count=k.minute_count+1,
  day_start=(now() at time zone 'UTC')::date,day_count=k.day_count+1,last_used_at=now() where c.id=k.id;
 if p_action is null or p_action not in ('authenticate','context','search','report','audit','commit')
  or jsonb_typeof(coalesce(p_args,'null'::jsonb)) is distinct from 'object' then return jsonb_build_object('error','invalid_input'); end if;
 if p_action='commit' and k.scope<>'write' then return jsonb_build_object('error','write_scope_required'); end if;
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
revoke all on function public.mcp_request(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.mcp_request(text,text,jsonb) to anon;
commit;
