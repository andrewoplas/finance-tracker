-- Spending budgets: named monthly or yearly budgets that sort entries by rule.
-- Additive: two new tables, two new columns on transactions (no rows rewritten)
-- and a scope on spending links. tag_budgets stays in place, unused by new code.
--
-- Which budget an entry counts in is worked out when it is read, by
-- budget_month_status, so every write path (quick log, card texts, recurring,
-- imports, API) works unchanged. An entry only stores a choice made by hand.
begin;
-- Adding columns to transactions needs a brief exclusive lock: give up rather than queue behind a long one.
set local lock_timeout='5s';

-- 1. Budgets and their dated versions. A month uses the latest version that had
-- started by then, so a new amount or rule never changes an earlier month.
create table public.spending_budgets (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id),
 name text not null check(length(trim(name)) between 1 and 60),
 -- First month the budget no longer applies to; earlier months keep it.
 archived_from text check(archived_from ~ '^\d{4}-(0[1-9]|1[0-2])$'),
 created_at timestamptz not null default now(),
 constraint spending_budgets_owner_id unique(user_id,id)
);
create unique index spending_budgets_active_name on public.spending_budgets(user_id,lower(name)) where archived_from is null;
create table public.spending_budget_versions (
 budget_id uuid not null,
 user_id uuid not null,
 from_month text not null check(from_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
 amount numeric(12,2) not null check(amount>0),
 period text not null check(period in ('monthly','yearly')),
 -- When an entry fits several budgets, the lowest position wins.
 position integer not null,
 -- Any of these tags (empty: any tag or none) and any of these words in the name (empty: any name).
 tag_ids uuid[] not null default '{}',
 words text[] not null default '{}',
 created_at timestamptz not null default now(),
 primary key(budget_id,from_month),
 constraint spending_budget_versions_owner foreign key(user_id,budget_id) references public.spending_budgets(user_id,id),
 constraint spending_budget_versions_rule check(cardinality(tag_ids)+cardinality(words)>0)
);
create index spending_budget_versions_user on public.spending_budget_versions(user_id,budget_id);
alter table public.spending_budgets enable row level security;
alter table public.spending_budget_versions enable row level security;
create policy owner_read on public.spending_budgets for select to authenticated using((select auth.uid())=user_id);
create policy owner_read on public.spending_budget_versions for select to authenticated using((select auth.uid())=user_id);
revoke all on public.spending_budgets,public.spending_budget_versions from public,anon,authenticated,service_role;
grant select on public.spending_budgets,public.spending_budget_versions to authenticated;

-- 2. The choice made by hand on an entry: auto (use the rules), manual (this
-- budget) or none. Captured by the audit snapshot like every other column.
alter table public.transactions
 add column budget_mode text not null default 'auto' check(budget_mode in ('auto','manual','none')),
 add column budget_id uuid,
 add constraint transactions_budget_choice check((budget_mode='manual')=(budget_id is not null)),
 add constraint transactions_budget_owner foreign key(user_id,budget_id) references public.spending_budgets(user_id,id);

create function public.validate_transaction_budget() returns trigger
language plpgsql set search_path='' as $$
begin
 -- Undo can restore a snapshot from before these columns existed.
 new.budget_mode:=coalesce(new.budget_mode,'auto');
 if new.type<>'expense' then new.budget_mode:='auto'; new.budget_id:=null; end if;
 if new.budget_id is not null and not exists(select 1 from public.spending_budgets b where b.id=new.budget_id and b.user_id=new.user_id)
  then raise exception 'Choose one of your budgets'; end if;
 return new;
end $$;
create trigger validate_transaction_budget before insert or update on public.transactions for each row execute function public.validate_transaction_budget();
revoke all on function public.validate_transaction_budget() from public,anon,authenticated,service_role;

-- The operation's "budget" value ("auto", "none" or a budget id) as the two columns.
create function public.budget_choice_mode(choice text) returns text language sql immutable set search_path='' as $$
 select case when choice is null or choice='auto' then 'auto' when choice='none' then 'none' else 'manual' end $$;
create function public.budget_choice_id(choice text) returns uuid language sql immutable set search_path='' as $$
 select case when choice is null or choice in ('auto','none') then null else choice::uuid end $$;
revoke all on function public.budget_choice_mode(text),public.budget_choice_id(text) from public,anon,authenticated,service_role;

-- 3. The one budget calculation, used by the app, the API, MCP and widget links.
-- Same basis as the monthly report's personal total: expense report rows by
-- report month, own share only, collections left out. Each entry is matched
-- with the budgets of its own month, so it counts in at most one. A yearly
-- budget adds up January to p_month. Amounts are whole centavos.
-- Runs as the caller: signed-in users are limited by row-level security, and
-- p_owner scopes the security-definer callers.
create function public.budget_month_status(p_owner uuid,p_month text,p_entries boolean default false) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare v_from text; result jsonb;
begin
 if p_month is null or p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Valid month required' using errcode='22023'; end if;
 -- Earlier months are only read when a yearly budget needs them.
 select case when exists(
  select 1 from public.spending_budgets b
  join lateral (select x.period from public.spending_budget_versions x where x.budget_id=b.id and x.user_id=p_owner and x.from_month<=p_month order by x.from_month desc limit 1) v on true
  where b.user_id=p_owner and v.period='yearly' and (b.archived_from is null or b.archived_from>p_month)
 ) then left(p_month,4)||'-01' else p_month end into v_from;
 with months as (
  select to_char(d,'YYYY-MM') m from generate_series((v_from||'-01')::date::timestamp,(p_month||'-01')::date::timestamp,interval '1 month') d
 ), active as (
  select months.m,b.id,b.name,v.from_month,(select min(x.from_month) from public.spending_budget_versions x where x.budget_id=b.id) starts,v.amount,v.period,v.position,v.tag_ids,v.words
  from months cross join public.spending_budgets b
  join lateral (select x.* from public.spending_budget_versions x where x.budget_id=b.id and x.user_id=p_owner and x.from_month<=months.m order by x.from_month desc limit 1) v on true
  where b.user_id=p_owner and (b.archived_from is null or b.archived_from>months.m)
 ), rows as (
  select t.id entry_id,t.id transaction_id,t.report_month,t.report_month transaction_month,t.date,t.description,t.tag_ids,t.budget_mode,t.budget_id,t.review_status,
   round(case when t.attribution='personal' then t.amount else t.personal_amount end*100)::bigint cents
  from public.transactions t
  where t.user_id=p_owner and t.report_month>=v_from and t.report_month<=p_month and t.type='expense'
   and not exists(select 1 from public.workflow_transactions w where w.transaction_id=t.id and w.user_id=t.user_id and w.kind='collection')
   and not exists(select 1 from public.installment_plans p where p.transaction_id=t.id and p.user_id=t.user_id and p.reporting_basis='billing')
  union all
  select s.id,t.id,s.report_month,t.report_month,s.bill_date,t.description,t.tag_ids,t.budget_mode,t.budget_id,t.review_status,
   round(case when t.attribution='personal' then s.amount else s.personal_amount end*100)::bigint
  from public.installment_items s
  join public.installment_plans p on p.id=s.plan_id and p.user_id=s.user_id and p.reporting_basis='billing'
  join public.transactions t on t.id=p.transaction_id and t.user_id=p.user_id
  where s.user_id=p_owner and s.report_month>=v_from and s.report_month<=p_month and t.type='expense'
 ), matched as (
  select r.*,a.id matched_id
  from rows r
  left join lateral (
   select a.id from active a
   where a.m=r.report_month and case r.budget_mode
    when 'none' then false
    when 'manual' then a.id=r.budget_id
    else (cardinality(a.tag_ids)=0 or a.tag_ids && r.tag_ids)
     and (cardinality(a.words)=0 or exists(select 1 from unnest(a.words) w where strpos(lower(coalesce(r.description,'')),lower(w))>0))
   end
   order by a.position,a.id limit 1
  ) a on true
 ), counted as (
  -- This month's rows, plus earlier ones that count in a yearly budget.
  select x.*,c.id in_budget from matched x
  left join active c on c.m=p_month and c.id=x.matched_id and (c.period='yearly' or x.report_month=p_month)
  where x.report_month=p_month or c.id is not null
 ), totals as (
  select in_budget,sum(cents)::bigint spent,coalesce(sum(cents) filter(where review_status='pending'),0)::bigint to_check,count(*)::integer n
  from counted group by in_budget
 )
 select jsonb_build_object(
  'month',p_month,
  'budgets',coalesce((select jsonb_agg(jsonb_build_object(
    'id',a.id,'name',a.name,'period',a.period,'amount',round(a.amount*100)::bigint,'from_month',a.from_month,'starts',a.starts,
    'tag_ids',to_jsonb(a.tag_ids),'words',to_jsonb(a.words),
    'spent',coalesce(t.spent,0),'to_check',coalesce(t.to_check,0),'count',coalesce(t.n,0)) order by a.position,a.id)
   from active a left join totals t on t.in_budget=a.id where a.m=p_month),'[]'),
  'outside',coalesce((select jsonb_build_object('spent',t.spent,'to_check',t.to_check,'count',t.n) from totals t where t.in_budget is null),
   jsonb_build_object('spent',0,'to_check',0,'count',0)),
  'entries',case when p_entries then coalesce((select jsonb_agg(jsonb_build_object(
    'id',c.entry_id,'transaction_id',c.transaction_id,'transaction_month',c.transaction_month,'date',c.date,'description',coalesce(c.description,''),
    'amount',c.cents,'budget_id',c.in_budget,'choice',c.budget_mode,'to_check',c.review_status='pending') order by c.date desc,c.entry_id)
   from counted c),'[]') end
 ) into result;
 return result;
end $$;
revoke all on function public.budget_month_status(uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.budget_month_status(uuid,text,boolean) to authenticated;

-- 4. Owner-only writes. Months already past are never changed.
create function public.save_spending_budget(p_values jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v_now text:=to_char(now() at time zone 'Asia/Manila','YYYY-MM'); v_id uuid; v_first text; v_from text;
 v_name text:=trim(p_values->>'name'); v_tags uuid[]; v_words text[]; v_position integer; v_budget public.spending_budgets;
begin
 if actor is null then raise exception 'Authentication required' using errcode='28000'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
 if coalesce(length(v_name),0) not between 1 and 60 then raise exception 'Give the budget a name'; end if;
 if coalesce(p_values->>'amount','') !~ '^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$' or (p_values->>'amount')::numeric<=0 then raise exception 'Use an amount above zero'; end if;
 if coalesce(p_values->>'period','') not in ('monthly','yearly') then raise exception 'Choose monthly or yearly'; end if;
 v_from:=p_values->>'from_month';
 if coalesce(v_from,'') !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Choose a start month'; end if;
 v_tags:=array(select distinct x::uuid from jsonb_array_elements_text(coalesce(p_values->'tag_ids','[]')) x);
 v_words:=array(select distinct lower(trim(x)) from jsonb_array_elements_text(coalesce(p_values->'words','[]')) x where trim(x)<>'' order by 1);
 if cardinality(v_tags)+cardinality(v_words)=0 then raise exception 'Choose a tag or type a word, so entries can be matched'; end if;
 if cardinality(v_tags)>50 or cardinality(v_words)>50 or exists(select 1 from unnest(v_words) w where length(w)>60) then raise exception 'Too many tags or words'; end if;
 if exists(select 1 from unnest(v_tags) x where not exists(select 1 from public.tags t where t.id=x and t.user_id=actor)) then raise exception 'Choose one of your tags'; end if;
 v_id:=(p_values->>'id')::uuid;
 if exists(select 1 from public.spending_budgets b where b.user_id=actor and b.archived_from is null and lower(b.name)=lower(v_name) and b.id is distinct from v_id)
  then raise exception 'You already have a budget with that name'; end if;
 if v_id is null then
  if (select count(*) from public.spending_budgets b where b.user_id=actor and b.archived_from is null)>=50 then raise exception 'Archive a budget before adding another'; end if;
  insert into public.spending_budgets(user_id,name) values(actor,v_name) returning id into v_id;
  -- New budgets go last, so they never take entries from the ones already there.
  select coalesce(max(v.position),0)+1 into v_position from public.spending_budget_versions v where v.user_id=actor;
 else
  select * into v_budget from public.spending_budgets b where b.id=v_id and b.user_id=actor for update;
  if not found or v_budget.archived_from is not null then raise exception 'Budget unavailable'; end if;
  select min(v.from_month) into v_first from public.spending_budget_versions v where v.budget_id=v_id;
  if v_from<v_now then raise exception 'Past months can’t be changed. Choose this month or later.'; end if;
  select v.position into v_position from public.spending_budget_versions v where v.budget_id=v_id order by v.from_month<=v_from desc,abs((v.from_month||'-01')::date-(v_from||'-01')::date) limit 1;
  update public.spending_budgets set name=v_name where id=v_id;
  -- A change replaces only its own month's version, so earlier months and changes
  -- set for later both stay. "move_start" moves the start of a budget that hasn't begun.
  if coalesce((p_values->>'move_start')::boolean,false) then
   if v_first<=v_now then raise exception 'This budget has already started'; end if;
   delete from public.spending_budget_versions v where v.budget_id=v_id and (v.from_month=v_first or v.from_month<=v_from);
  else
   if v_from<v_first then raise exception 'This budget starts later. Choose its first month or after.'; end if;
   delete from public.spending_budget_versions v where v.budget_id=v_id and v.from_month=v_from;
  end if;
 end if;
 insert into public.spending_budget_versions(budget_id,user_id,from_month,amount,period,position,tag_ids,words)
 values(v_id,actor,v_from,(p_values->>'amount')::numeric,p_values->>'period',v_position,v_tags,v_words);
 return v_id;
end $$;
create function public.archive_spending_budget(p_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v_month text:=to_char(now() at time zone 'Asia/Manila','YYYY-MM');
begin
 if actor is null then raise exception 'Authentication required' using errcode='28000'; end if;
 update public.spending_budgets set archived_from=v_month where id=p_id and user_id=actor and archived_from is null;
 if not found then raise exception 'Budget unavailable'; end if;
 return v_month;
end $$;
revoke all on function public.save_spending_budget(jsonb),public.archive_spending_budget(uuid) from public,anon,authenticated,service_role;
grant execute on function public.save_spending_budget(jsonb),public.archive_spending_budget(uuid) to authenticated;

-- 5. commit_financial_operation_base: create, amend and undo carry the budget
-- choice. Otherwise identical to 20261012010000. Omitting "budget" on an amend
-- keeps the stored choice, as omitting tag_ids does.
create or replace function public.commit_financial_operation_base(request_id uuid, operation jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
 actor uuid := auth.uid(); previous public.financial_requests; current_row public.transactions;
 result_row public.transactions; entry jsonb; result jsonb := '[]'; kind text := operation->>'action';
 audit_row public.financial_audit; recurring public.recurring_transactions; next_day date; month_start date;
begin
 if actor is null then raise exception 'Authentication required' using errcode = '28000'; end if;
 -- Serialize per owner so retries and overlapping batches cannot race.
 perform pg_advisory_xact_lock(hashtextextended(actor::text, 0));
 select * into previous from public.financial_requests r where r.user_id = actor and r.request_id = commit_financial_operation_base.request_id;
 if found then
   if previous.payload <> operation then raise exception 'Idempotency key reused with different payload'; end if;
   return previous.result;
 end if;
 if kind = 'create' then
   if jsonb_typeof(operation->'entries') <> 'array' or jsonb_array_length(operation->'entries') not between 1 and 100 then raise exception 'Invalid batch'; end if;
   for entry in select value from jsonb_array_elements(operation->'entries') loop
     if entry->>'time' is not null and entry->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$' then raise exception 'Invalid transaction time'; end if;
     if entry->>'type' = 'expense' and entry->>'category_id' is null then raise exception 'Choose a category for this expense'; end if;
     if entry->>'amount' is null or not ((entry->>'amount') ~ '^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$') then raise exception 'Exact decimal amount required'; end if;
     insert into public.transactions(user_id,account_id,category_id,wallet_id,type,amount,description,date,time,to_account_id,bill_date,paid_date,report_month,attribution,personal_amount,review_status,tag_ids,budget_mode,budget_id)
     values(actor,(entry->>'account_id')::uuid,(entry->>'category_id')::uuid,(entry->>'wallet_id')::uuid,entry->>'type',(entry->>'amount')::numeric,
       entry->>'description',(entry->>'date')::date,(entry->>'time')::time,(entry->>'to_account_id')::uuid,(entry->>'bill_date')::date,(entry->>'paid_date')::date,
       entry->>'report_month',coalesce(entry->>'attribution','personal'),coalesce((entry->>'personal_amount')::numeric,0),coalesce(entry->>'review_status','pending'),array(select jsonb_array_elements_text(coalesce(entry->'tag_ids','[]'))::uuid),
       public.budget_choice_mode(entry->>'budget'),public.budget_choice_id(entry->>'budget')) returning * into result_row;
     result := result || jsonb_build_array(to_jsonb(result_row));
   end loop;
 elsif kind = 'post_recurring' then
   result:=public.post_recurring_occurrence(actor,(operation->>'id')::uuid,(operation->>'expected_next_date')::date,(now() at time zone 'Asia/Manila'));
 elsif kind in ('amend','reverse') then
   select * into current_row from public.transactions where id = (operation->>'id')::uuid and user_id = actor for update;
   if not found then raise exception 'Transaction unavailable'; end if;
   if (operation->>'expected_revision') is null or current_row.revision <> (operation->>'expected_revision')::integer then raise exception 'Revision conflict' using errcode = '40001'; end if;
   if kind = 'reverse' then
     delete from public.transactions where id = current_row.id;
     result := jsonb_build_object('reversed',current_row.id);
   else
     entry := operation->'entry';
     if entry->>'time' is not null and entry->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$' then raise exception 'Invalid transaction time'; end if;
     if entry->>'type' = 'expense' and entry->>'category_id' is null then raise exception 'Choose a category for this expense'; end if;
     if entry->>'amount' is null or not ((entry->>'amount') ~ '^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$') then raise exception 'Exact decimal amount required'; end if;
     update public.transactions set account_id=(entry->>'account_id')::uuid, category_id=(entry->>'category_id')::uuid,
       wallet_id=(entry->>'wallet_id')::uuid,type=entry->>'type',amount=(entry->>'amount')::numeric,description=entry->>'description',
       date=(entry->>'date')::date,time=case when entry ? 'time' then (entry->>'time')::time else current_row.time end,to_account_id=(entry->>'to_account_id')::uuid,bill_date=(entry->>'bill_date')::date,paid_date=(entry->>'paid_date')::date,
       report_month=entry->>'report_month',attribution=entry->>'attribution',personal_amount=(entry->>'personal_amount')::numeric,review_status=entry->>'review_status',
       tag_ids=case when entry ? 'tag_ids' then array(select jsonb_array_elements_text(entry->'tag_ids')::uuid) else current_row.tag_ids end,
       budget_mode=case when entry ? 'budget' then public.budget_choice_mode(entry->>'budget') else current_row.budget_mode end,
       budget_id=case when entry ? 'budget' then public.budget_choice_id(entry->>'budget') else current_row.budget_id end
       where id=current_row.id returning * into result_row;
     result := to_jsonb(result_row);
   end if;
 elsif kind = 'undo' then
   select * into audit_row from public.financial_audit where user_id=actor and transaction_id=(operation->>'id')::uuid order by id desc limit 1;
   if not found or (operation->>'expected_audit_id') is null or audit_row.id::text <> operation->>'expected_audit_id' then raise exception 'Audit conflict' using errcode='40001'; end if;
   if audit_row.before_row is null then
     delete from public.transactions where id=audit_row.transaction_id and user_id=actor;
   elsif audit_row.after_row is null then
     result_row := jsonb_populate_record(null::public.transactions,audit_row.before_row);
     result_row.revision := result_row.revision + 1;
     insert into public.transactions select (result_row).*;
   else
     result_row := jsonb_populate_record(null::public.transactions,audit_row.before_row);
     update public.transactions set account_id=result_row.account_id, category_id=result_row.category_id,
       wallet_id=result_row.wallet_id,type=result_row.type,amount=result_row.amount,description=result_row.description,
       date=result_row.date,time=result_row.time,to_account_id=result_row.to_account_id,bill_date=result_row.bill_date,paid_date=result_row.paid_date,
       report_month=result_row.report_month,attribution=result_row.attribution,personal_amount=result_row.personal_amount,review_status=result_row.review_status,tag_ids=coalesce(result_row.tag_ids,'{}'),
       budget_mode=coalesce(result_row.budget_mode,'auto'),budget_id=result_row.budget_id
       where id=audit_row.transaction_id and user_id=actor;

   end if;
   result := jsonb_build_object('undone',audit_row.transaction_id);
 else raise exception 'Unsupported operation'; end if;
 insert into public.financial_requests values(actor,request_id,operation,result,now());
 return result;
end $$;
revoke all on function public.commit_financial_operation_base(uuid,jsonb) from public, authenticated;

-- 6. api_request: adds the read-only "budgets" action. Otherwise identical to 20261206020000.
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
 if p_action is null or p_action not in ('authenticate','context','search','report','budgets','audit','commit','expense_preview','expense_commit')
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
 if p_action='budgets' then
  -- {"month"} for totals, plus {"entries":true} to list the entries counted.
  v_month:=p_args->>'month';
  if v_month is null or v_month !~ '^[1-9]\d{3}-(0[1-9]|1[0-2])$' or exists(select 1 from jsonb_object_keys(p_args) x where x not in ('month','entries'))
   or jsonb_typeof(coalesce(p_args->'entries','false'::jsonb))<>'boolean' then return jsonb_build_object('error','invalid_input'); end if;
  return jsonb_build_object('result',public.budget_month_status(v_owner,v_month,coalesce((p_args->>'entries')::boolean,false)));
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

-- 7. Secret links get a scope. Existing links stay 'spending' and still show
-- only the month's total; a 'budgets' link shows budget names and totals only.
alter table public.spending_links add column scope text not null default 'spending' check(scope in ('spending','budgets'));
create or replace function public.manage_spending_link(p_action text,p_values jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); target public.spending_links; result jsonb;
begin
 if actor is null then raise exception 'Authentication required' using errcode='28000'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
 if p_action='list' then
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'label',l.label,'scope',l.scope,'created_at',l.created_at,'last_used_at',l.last_used_at) order by l.created_at desc),'[]') into result
   from public.spending_links l where l.user_id=actor and l.revoked_at is null;
  return result;
 elsif p_action='create' then
  if jsonb_typeof(p_values) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_values) k where k not in ('label','token_hash','scope'))
   or coalesce(p_values->>'scope','spending') not in ('spending','budgets')
   or coalesce(p_values->>'token_hash','') !~ '^[a-f0-9]{64}$'
   or length(trim(coalesce(p_values->>'label',''))) not between 1 and 60 then raise exception 'Invalid link settings'; end if;
  if (select count(*) from public.spending_links l where l.user_id=actor and l.revoked_at is null)>=5 then raise exception 'Revoke an unused link before creating another'; end if;
  insert into public.spending_links(user_id,label,token_hash,scope) values(actor,trim(p_values->>'label'),p_values->>'token_hash',coalesce(p_values->>'scope','spending')) returning * into target;
  return jsonb_build_object('id',target.id,'label',target.label,'scope',target.scope,'created_at',target.created_at);
 elsif p_action='revoke' then
  if coalesce(p_values->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Link unavailable'; end if;
  update public.spending_links l set revoked_at=coalesce(l.revoked_at,now()) where l.id=(p_values->>'id')::uuid and l.user_id=actor returning * into target;
  if not found then raise exception 'Link unavailable'; end if;
  return jsonb_build_object('revoked',target.id);
 end if;
 raise exception 'Unsupported link action';
end $$;
revoke all on function public.manage_spending_link(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.manage_spending_link(text,jsonb) to authenticated;

-- Checks a link of one scope and counts the call against its limits. Internal.
create schema if not exists finance_private;
create function finance_private.claim_spending_link(p_token text,p_scope text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l public.spending_links;
begin
 if p_token is null or p_token !~ '^ft_link_[a-f0-9]{64}$' then return jsonb_build_object('error','not_found'); end if;
 select * into l from public.spending_links s where s.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') and s.scope=p_scope for update;
 if not found or l.revoked_at is not null then return jsonb_build_object('error','not_found'); end if;
 if l.minute_start<date_trunc('minute',now()) then l.minute_count:=0; end if;
 if l.day_start<>(now() at time zone 'UTC')::date then l.day_count:=0; end if;
 if l.minute_count>=60 or l.day_count>=2000 then return jsonb_build_object('error','rate_limited'); end if;
 update public.spending_links s set minute_start=date_trunc('minute',now()),minute_count=l.minute_count+1,
  day_start=(now() at time zone 'UTC')::date,day_count=l.day_count+1,last_used_at=now() where s.id=l.id;
 return jsonb_build_object('owner',l.user_id);
end $$;
revoke all on function finance_private.claim_spending_link(text,text) from public,anon,authenticated,service_role;

create or replace function public.spending_link_month_expenses(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare claim jsonb; v_owner uuid; v_today date:=(now() at time zone 'Asia/Manila')::date; v_month text; v_total numeric; v_count integer;
begin
 claim:=finance_private.claim_spending_link(p_token,'spending');
 if claim ? 'error' then return claim; end if;
 v_owner:=(claim->>'owner')::uuid;
 v_month:=to_char(v_today,'YYYY-MM');
 select coalesce(sum((r.entry->>'amount')::numeric),0),count(*) into v_total,v_count
  from public.finance_report_rows r
  where r.user_id=v_owner and r.report_month=v_month
   and r.entry->>'type'='expense' and r.entry->>'reversed_at' is null
   and coalesce(r.entry->>'report_kind','transaction')<>'collection'
   -- Only billing-basis installment items count by their bill; a regular
   -- expense's card bill_date does not change when it was spent.
   and (case when r.entry->>'report_kind'='installment' then r.entry->>'bill_date' else r.entry->>'date' end)::date<=v_today;
 return jsonb_build_object('result',jsonb_build_object('month',v_month,'through',v_today,'expenses',to_char(v_total,'FM999999999990.00'),'count',v_count));
end $$;
revoke all on function public.spending_link_month_expenses(text) from public,anon,authenticated,service_role;
grant execute on function public.spending_link_month_expenses(text) to anon;

-- Public read for a budgets link: this Manila month's budgets. Names and totals
-- only; never entries, ids, tags or matching words.
create function public.budget_link_status(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare claim jsonb; v_today date:=(now() at time zone 'Asia/Manila')::date; v_month text:=to_char(v_today,'YYYY-MM');
begin
 claim:=finance_private.claim_spending_link(p_token,'budgets');
 if claim ? 'error' then return claim; end if;
 return jsonb_build_object('result',jsonb_build_object('month',v_month,'through',v_today,'budgets',coalesce((
  select jsonb_agg(jsonb_build_object('name',b->'name','period',b->'period','amount',b->'amount','spent',b->'spent','to_check',b->'to_check') order by n)
  from jsonb_array_elements(public.budget_month_status((claim->>'owner')::uuid,v_month,false)->'budgets') with ordinality x(b,n)),'[]')));
end $$;
revoke all on function public.budget_link_status(text) from public,anon,authenticated,service_role;
grant execute on function public.budget_link_status(text) to anon;
commit;
