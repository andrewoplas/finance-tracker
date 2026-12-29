-- Yearly wallets: spending budgets that hold several kinds of spending for a year.
-- Only a number to spend down. They are not accounts, and are unrelated to the old,
-- empty public.wallets table (balances) or transactions.wallet_id.
-- Additive: new columns with defaults and three redefined functions. No rows change.
begin;
set local lock_timeout='5s';
alter table public.spending_budgets add column kind text not null default 'budget' check(kind in ('budget','wallet'));
alter table public.spending_budget_versions
 -- Only entries in these categories (empty: any).
 add column category_ids uuid[] not null default '{}',
 -- Other ways in, besides tag_ids and words: [{"tag_ids":[],"words":[]}]. An entry needs to fit one.
 add column more_rules jsonb not null default '[]' check(jsonb_typeof(more_rules)='array'),
 -- A wallet may have no rule at all; save_spending_budget still requires one for a budget.
 drop constraint spending_budget_versions_rule;

-- One rule: any of its tags and any of its words. A rule with neither fits nothing.
create function public.budget_rule_fits(p_tags uuid[],p_words text[],p_entry_tags uuid[],p_description text) returns boolean
language sql immutable set search_path='' as $$
 select cardinality(p_tags)+cardinality(p_words)>0
  and (cardinality(p_tags)=0 or p_tags && p_entry_tags)
  and (cardinality(p_words)=0 or exists(select 1 from unnest(p_words) w where strpos(lower(coalesce(p_description,'')),lower(w))>0)) $$;
revoke all on function public.budget_rule_fits(uuid[],text[],uuid[],text) from public,anon,service_role;
grant execute on function public.budget_rule_fits(uuid[],text[],uuid[],text) to authenticated;

-- As 20261229000000, plus kinds, categories and extra rules.
create or replace function public.budget_month_status(p_owner uuid,p_month text,p_entries boolean default false) returns jsonb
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
  select months.m,b.id,b.name,b.kind,v.from_month,(select min(x.from_month) from public.spending_budget_versions x where x.budget_id=b.id) starts,v.amount,v.period,v.position,v.tag_ids,v.words,v.category_ids,v.more_rules
  from months cross join public.spending_budgets b
  join lateral (select x.* from public.spending_budget_versions x where x.budget_id=b.id and x.user_id=p_owner and x.from_month<=months.m order by x.from_month desc limit 1) v on true
  where b.user_id=p_owner and (b.archived_from is null or b.archived_from>months.m)
 ), rows as (
  select t.id entry_id,t.id transaction_id,t.report_month,t.report_month transaction_month,t.date,t.description,t.tag_ids,t.category_id,t.budget_mode,t.budget_id,t.review_status,
   round(case when t.attribution='personal' then t.amount else t.personal_amount end*100)::bigint cents
  from public.transactions t
  where t.user_id=p_owner and t.report_month>=v_from and t.report_month<=p_month and t.type='expense'
   and not exists(select 1 from public.workflow_transactions w where w.transaction_id=t.id and w.user_id=t.user_id and w.kind='collection')
   and not exists(select 1 from public.installment_plans p where p.transaction_id=t.id and p.user_id=t.user_id and p.reporting_basis='billing')
  union all
  select s.id,t.id,s.report_month,t.report_month,s.bill_date,t.description,t.tag_ids,t.category_id,t.budget_mode,t.budget_id,t.review_status,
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
    else (cardinality(a.category_ids)=0 or r.category_id=any(a.category_ids)) and (
     public.budget_rule_fits(a.tag_ids,a.words,r.tag_ids,r.description)
     or exists(select 1 from jsonb_array_elements(a.more_rules) x where public.budget_rule_fits(
      array(select jsonb_array_elements_text(x->'tag_ids'))::uuid[],array(select jsonb_array_elements_text(x->'words')),r.tag_ids,r.description)))
   end
   -- Monthly budgets win over wallets, whatever their positions.
   order by a.kind='wallet',a.position,a.id limit 1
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
    'id',a.id,'name',a.name,'kind',a.kind,'period',a.period,'amount',round(a.amount*100)::bigint,'from_month',a.from_month,'starts',a.starts,
    'tag_ids',to_jsonb(a.tag_ids),'words',to_jsonb(a.words),'category_ids',to_jsonb(a.category_ids),'more_rules',a.more_rules,
    'spent',coalesce(t.spent,0),'to_check',coalesce(t.to_check,0),'count',coalesce(t.n,0)) order by a.kind='wallet',a.position,a.id)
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

-- As 20261229000000, plus kind (set once, on creation), category_ids and more_rules.
create or replace function public.save_spending_budget(p_values jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v_now text:=to_char(now() at time zone 'Asia/Manila','YYYY-MM'); v_id uuid; v_first text; v_from text;
 v_name text:=trim(p_values->>'name'); v_tags uuid[]; v_words text[]; v_position integer; v_budget public.spending_budgets;
 v_kind text:=coalesce(p_values->>'kind','budget'); v_categories uuid[]; v_more jsonb; v_rule jsonb; v_last public.spending_budget_versions;
begin
 if actor is null then raise exception 'Authentication required' using errcode='28000'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
 if coalesce(length(v_name),0) not between 1 and 60 then raise exception 'Give the budget a name'; end if;
 if coalesce(p_values->>'amount','') !~ '^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$' or (p_values->>'amount')::numeric<=0 then raise exception 'Use an amount above zero'; end if;
 if coalesce(p_values->>'period','') not in ('monthly','yearly') then raise exception 'Choose monthly or yearly'; end if;
 v_from:=p_values->>'from_month';
 if coalesce(v_from,'') !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Choose a start month'; end if;
 v_id:=(p_values->>'id')::uuid;
 if v_id is not null then
  select b.kind into v_kind from public.spending_budgets b where b.id=v_id and b.user_id=actor;
  if p_values->>'kind'<>v_kind then raise exception 'A budget can’t become a wallet, or the other way round. Add a new one instead.'; end if;
  -- What a caller leaves out keeps its current value.
  select v.* into v_last from public.spending_budget_versions v where v.budget_id=v_id and v.user_id=actor
   order by v.from_month<=v_from desc,abs((v.from_month||'-01')::date-(v_from||'-01')::date) limit 1;
 end if;
 if coalesce(v_kind,'budget') not in ('budget','wallet') then raise exception 'Choose a budget or a wallet'; end if;
 if v_kind='wallet' and p_values->>'period'<>'yearly' then raise exception 'A wallet is for a whole year'; end if;
 v_tags:=array(select distinct x::uuid from jsonb_array_elements_text(coalesce(p_values->'tag_ids','[]')) x);
 v_words:=array(select distinct lower(trim(x)) from jsonb_array_elements_text(coalesce(p_values->'words','[]')) x where trim(x)<>'' order by 1);
 v_categories:=case when p_values ? 'category_ids' then array(select distinct x::uuid from jsonb_array_elements_text(p_values->'category_ids') x) else coalesce(v_last.category_ids,'{}') end;
 if p_values ? 'category_ids' and exists(select 1 from unnest(v_categories) x where not exists(select 1 from public.categories c where c.id=x and c.user_id=actor)) then raise exception 'Choose one of your categories'; end if;
 v_more:='[]';
 if jsonb_typeof(coalesce(p_values->'more_rules','[]'))<>'array' or jsonb_array_length(coalesce(p_values->'more_rules','[]'))>10 then raise exception 'Too many extra rules'; end if;
 for v_rule in select * from jsonb_array_elements(coalesce(p_values->'more_rules',v_last.more_rules,'[]')) loop
  v_rule:=jsonb_build_object(
   'tag_ids',(select coalesce(jsonb_agg(distinct x::uuid),'[]') from jsonb_array_elements_text(coalesce(v_rule->'tag_ids','[]')) x),
   'words',(select coalesce(jsonb_agg(distinct lower(trim(x))),'[]') from jsonb_array_elements_text(coalesce(v_rule->'words','[]')) x where trim(x)<>''));
  if jsonb_array_length(v_rule->'tag_ids')+jsonb_array_length(v_rule->'words')=0 then raise exception 'Each extra rule needs a tag or a word'; end if;
  if jsonb_array_length(v_rule->'tag_ids')>50 or jsonb_array_length(v_rule->'words')>50 or exists(select 1 from jsonb_array_elements_text(v_rule->'words') w where length(w)>60) then raise exception 'Too many tags or words'; end if;
  if exists(select 1 from jsonb_array_elements_text(v_rule->'tag_ids') x where not exists(select 1 from public.tags t where t.id=x::uuid and t.user_id=actor)) then raise exception 'Choose one of your tags'; end if;
  v_more:=v_more||jsonb_build_array(v_rule);
 end loop;
 -- A wallet with no rule only holds entries picked by hand.
 if v_kind<>'wallet' and cardinality(v_tags)+cardinality(v_words)=0 then raise exception 'Choose a tag or type a word, so entries can be matched'; end if;
 if cardinality(v_tags)>50 or cardinality(v_words)>50 or exists(select 1 from unnest(v_words) w where length(w)>60) then raise exception 'Too many tags or words'; end if;
 if exists(select 1 from unnest(v_tags) x where not exists(select 1 from public.tags t where t.id=x and t.user_id=actor)) then raise exception 'Choose one of your tags'; end if;
 if exists(select 1 from public.spending_budgets b where b.user_id=actor and b.archived_from is null and lower(b.name)=lower(v_name) and b.id is distinct from v_id)
  then raise exception 'You already have a budget with that name'; end if;
 if v_id is null then
  if (select count(*) from public.spending_budgets b where b.user_id=actor and b.archived_from is null)>=50 then raise exception 'Archive a budget before adding another'; end if;
  insert into public.spending_budgets(user_id,name,kind) values(actor,v_name,v_kind) returning id into v_id;
  -- New budgets go last, so they never take entries from the ones already there. A monthly budget
  -- still comes before wallets, so it can't be added to months a wallet has already counted.
  if v_kind='budget' and v_from<v_now and exists(select 1 from public.spending_budgets b join public.spending_budget_versions v on v.budget_id=b.id
   where b.user_id=actor and b.kind='wallet' and v.from_month<v_now) then raise exception 'Past months can’t be changed. Choose this month or later.'; end if;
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
 insert into public.spending_budget_versions(budget_id,user_id,from_month,amount,period,position,tag_ids,words,category_ids,more_rules)
 values(v_id,actor,v_from,(p_values->>'amount')::numeric,p_values->>'period',v_position,v_tags,v_words,v_categories,v_more);
 return v_id;
end $$;

-- As 20261229000000, plus each item's kind.
create or replace function public.budget_link_status(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare claim jsonb; v_today date:=(now() at time zone 'Asia/Manila')::date; v_month text:=to_char(v_today,'YYYY-MM');
begin
 claim:=finance_private.claim_spending_link(p_token,'budgets');
 if claim ? 'error' then return claim; end if;
 return jsonb_build_object('result',jsonb_build_object('month',v_month,'through',v_today,'budgets',coalesce((
  select jsonb_agg(jsonb_build_object('name',b->'name','kind',b->'kind','period',b->'period','amount',b->'amount','spent',b->'spent','to_check',b->'to_check') order by n)
  from jsonb_array_elements(public.budget_month_status((claim->>'owner')::uuid,v_month,false)->'budgets') with ordinality x(b,n)),'[]')));
end $$;
commit;
