-- Runtime performance: missing indexes, RLS InitPlan caching, typed columns on
-- finance_report_rows, lateral joins on balance views, and single-round-trip
-- read RPCs for the monthly dashboard and 6-month wrap-up.
begin;

-- 1. Missing hot-path indexes.
create index if not exists idx_installment_items_user_month on public.installment_items(user_id, report_month);
create index if not exists idx_installment_items_user_due on public.installment_items(user_id, due_date);
create index if not exists idx_installment_payments_item on public.installment_payments(item_id, user_id);
create index if not exists idx_receivable_collections_receivable on public.receivable_collections(receivable_id, user_id);
create index if not exists idx_transactions_user_pending_date on public.transactions(user_id, date) where review_status = 'pending';
create index if not exists idx_accounts_user_created on public.accounts(user_id, created_at);
create index if not exists idx_categories_user on public.categories(user_id);
create index if not exists idx_recurring_user_active_next on public.recurring_transactions(user_id, next_date) where is_active;

-- 2. Wrap auth.uid() in (select auth.uid()) on older RLS policies so Postgres
-- caches the result once per statement (InitPlan) instead of per row.
alter policy "Users can view own profile" on public.profiles using ((select auth.uid()) = id);
alter policy "Users can update own profile" on public.profiles using ((select auth.uid()) = id);
alter policy "Users can insert own profile" on public.profiles with check ((select auth.uid()) = id);
alter policy "Users can manage own accounts" on public.accounts using ((select auth.uid()) = user_id);
alter policy "Users can manage own categories" on public.categories using ((select auth.uid()) = user_id);
alter policy own_transactions_read on public.transactions using ((select auth.uid()) = user_id);
alter policy "Users can manage own wallets" on public.wallets using ((select auth.uid()) = user_id);
alter policy "Users can manage own budgets" on public.budgets using ((select auth.uid()) = user_id);
alter policy "Users can manage own recurring transactions" on public.recurring_transactions using ((select auth.uid()) = user_id);
alter policy own_recurring_occurrences on public.recurring_occurrences using ((select auth.uid()) = user_id);
alter policy own_audit_read on public.financial_audit using ((select auth.uid()) = user_id);
alter policy own_request_read on public.financial_requests using ((select auth.uid()) = user_id);
alter policy own_retro on public.retro_plans using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

do $$ declare t text; begin
 foreach t in array array[
  'import_batches','installment_plans','installment_items','installment_payments',
  'receivables','receivable_collections','balance_reconciliations','workflow_transactions'
 ] loop
  execute format('alter policy owner_read on public.%I using ((select auth.uid()) = user_id)', t);
 end loop;
end $$;

-- 3. Expose typed columns on finance_report_rows (appended after user_id,
-- report_month, entry so existing callers stay compatible) so Postgres can push
-- type/id predicates down without materializing JSONB for filtered-out rows.
create or replace view public.finance_report_rows with (security_invoker=true) as
 select t.user_id, t.report_month,
  to_jsonb(t) || jsonb_build_object(
   'amount', t.amount::text,
   'personal_amount', t.personal_amount::text,
   'report_kind', case when exists(
    select 1 from public.workflow_transactions w
    where w.transaction_id = t.id and w.user_id = t.user_id and w.kind = 'collection'
   ) then 'collection' else 'transaction' end
  ) as entry,
  t.id as entry_id,
  t.type as entry_type,
  case when exists(
   select 1 from public.workflow_transactions w
   where w.transaction_id = t.id and w.user_id = t.user_id and w.kind = 'collection'
  ) then 'collection' else 'transaction' end as report_kind
 from public.transactions t
 where not exists(
  select 1 from public.installment_plans p
  where p.transaction_id = t.id and p.user_id = t.user_id and p.reporting_basis = 'billing'
 )
 union all
 select t.user_id, s.report_month,
  to_jsonb(t) || jsonb_build_object(
   'id', s.id,
   'source_transaction_id', t.id,
   'amount', s.amount::text,
   'personal_amount', s.personal_amount::text,
   'bill_date', s.bill_date,
   'paid_date', null,
   'report_month', s.report_month,
   'report_kind', 'installment'
  ) as entry,
  s.id as entry_id,
  t.type as entry_type,
  'installment'::text as report_kind
 from public.installment_plans p
 join public.installment_items s on s.plan_id = p.id and s.user_id = p.user_id
 join public.transactions t on t.id = p.transaction_id and t.user_id = p.user_id
 where p.reporting_basis = 'billing';

-- Avoid running the same correlated subquery twice per row on balance views.
create or replace view public.receivable_balances with (security_invoker=true) as
 select r.*,
  coalesce(c.collected, 0) as collected,
  r.amount - coalesce(c.collected, 0) as outstanding
 from public.receivables r
 left join lateral (
  select sum(t.amount) as collected
  from public.receivable_collections rc
  join public.transactions t on t.id = rc.transaction_id and t.user_id = rc.user_id
  where rc.receivable_id = r.id and rc.user_id = r.user_id
 ) c on true;

create or replace view public.installment_balances with (security_invoker=true) as
 select s.*,
  coalesce(p.paid, 0) as paid,
  s.amount - coalesce(p.paid, 0) as remaining
 from public.installment_items s
 left join lateral (
  select sum(t.amount) as paid
  from public.installment_payments ip
  join public.transactions t on t.id = ip.transaction_id and t.user_id = ip.user_id
  where ip.item_id = s.id and ip.user_id = s.user_id
 ) p on true;

-- 4. Single-round-trip RPC for /dashboard (month views: Today, Activity, Budget).
-- Returns transactions once (plus any collection/installment adjustments) and
-- aggregates the 3-month pace & budget-idea histories in SQL.
create or replace function public.dashboard_month_payload(
 p_month text,
 p_today date,
 p_view text default 'overview'
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
 v_actor uuid := (select auth.uid());
 v_month_date date;
 v_current_month text := to_char(p_today, 'YYYY-MM');
 v_quick_since date := (date_trunc('month', p_today) - interval '1 month')::date;
 v_tx_rows jsonb;
 v_tx_count integer;
 v_collection_ids jsonb;
 v_billing_plan_tx_ids jsonb;
 v_installment_entries jsonb;
 v_inst_count integer;
 v_categories jsonb;
 v_tag_budgets jsonb;
 v_tags jsonb;
 v_accounts jsonb;
 v_upcoming_recurring jsonb;
 v_upcoming_installments jsonb;
 v_needs_look integer;
 v_display_name text := null;
 v_spending_history jsonb := null;
 v_ideas_history jsonb := null;
 v_prev_months text[];
 v_finished_months text[];
begin
 if v_actor is null then
  raise exception 'Authentication required' using errcode = '28000';
 end if;
 if p_month is null or p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
  raise exception 'Valid month required' using errcode = '22023';
 end if;
 v_month_date := to_date(p_month || '-01', 'YYYY-MM-DD');

 with month_tx as (
  select id, revision, account_id, tag_ids, category_id, wallet_id, type,
   amount::text as amount, description, date, time, bill_date, paid_date,
   report_month, to_account_id, attribution, personal_amount::text as personal_amount,
   review_status
  from public.transactions
  where user_id = v_actor and report_month = p_month
  order by date desc, id asc
  limit 5001
 )
 select count(*), coalesce(jsonb_agg(to_jsonb(month_tx.*) order by date desc, id asc), '[]'::jsonb)
 into v_tx_count, v_tx_rows
 from month_tx;

 select coalesce(jsonb_agg(w.transaction_id), '[]'::jsonb)
 into v_collection_ids
 from public.workflow_transactions w
 join public.transactions t on t.id = w.transaction_id and t.user_id = w.user_id
 where w.user_id = v_actor and t.report_month = p_month and w.kind = 'collection';

 select coalesce(jsonb_agg(p.transaction_id), '[]'::jsonb)
 into v_billing_plan_tx_ids
 from public.installment_plans p
 join public.transactions t on t.id = p.transaction_id and t.user_id = p.user_id
 where p.user_id = v_actor and t.report_month = p_month and p.reporting_basis = 'billing';

 with inst as (
  select s.id as sort_id,
   to_jsonb(t) || jsonb_build_object(
    'id', s.id,
    'source_transaction_id', t.id,
    'amount', s.amount::text,
    'personal_amount', s.personal_amount::text,
    'bill_date', s.bill_date,
    'paid_date', null,
    'report_month', s.report_month,
    'report_kind', 'installment'
   ) as entry
  from public.installment_plans p
  join public.installment_items s on s.plan_id = p.id and s.user_id = p.user_id
  join public.transactions t on t.id = p.transaction_id and t.user_id = p.user_id
  where p.user_id = v_actor and p.reporting_basis = 'billing' and s.report_month = p_month
  order by s.id asc
  limit 5001
 )
 select count(*), coalesce(jsonb_agg(entry order by sort_id asc), '[]'::jsonb)
 into v_inst_count, v_installment_entries
 from inst;

 select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'type', c.type)), '[]'::jsonb)
 into v_categories
 from public.categories c
 where c.user_id = v_actor;

 select coalesce(jsonb_agg(jsonb_build_object('tag_id', b.tag_id, 'amount', b.amount::text)), '[]'::jsonb)
 into v_tag_budgets
 from (
  select tag_id, amount
  from public.tag_budgets
  where user_id = v_actor
  limit 501
 ) b;

 select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name) order by g.name asc), '[]'::jsonb)
 into v_tags
 from (
  select id, name
  from public.tags
  where user_id = v_actor
  order by name asc
  limit 501
 ) g;

 select coalesce(jsonb_agg(jsonb_build_object(
  'id', a.id, 'name', a.name, 'balance', a.balance,
  'opening_balance', a.opening_balance, 'is_archived', a.is_archived
 )), '[]'::jsonb)
 into v_accounts
 from (
  select id, name, balance, opening_balance, is_archived
  from public.accounts
  where user_id = v_actor
  limit 1001
 ) a;

 select coalesce(jsonb_agg(jsonb_build_object(
  'id', r.id, 'description', r.description, 'amount', r.amount::text,
  'next_date', r.next_date, 'type', r.type
 ) order by r.next_date asc), '[]'::jsonb)
 into v_upcoming_recurring
 from (
  select id, description, amount, next_date, type
  from public.recurring_transactions
  where user_id = v_actor and is_active = true and next_date >= p_today
  order by next_date asc
  limit 4
 ) r;

 select coalesce(jsonb_agg(jsonb_build_object(
  'id', i.id, 'due_date', i.due_date, 'remaining', i.remaining::text
 ) order by i.due_date asc), '[]'::jsonb)
 into v_upcoming_installments
 from (
  select id, due_date, remaining
  from public.installment_balances
  where user_id = v_actor and remaining > 0 and due_date >= p_today
  order by due_date asc
  limit 4
 ) i;

 select
  (select count(*) from public.transactions where user_id = v_actor and review_status = 'pending' and date >= v_quick_since)
  + (select count(*) from public.quick_log_inbox where user_id = v_actor and state = 'needs_review')
  + (select count(*) from public.card_sms_inbox where user_id = v_actor and state = 'needs_review')
 into v_needs_look;

 if p_view = 'overview' then
  select p.display_name into v_display_name
  from public.profiles p where p.id = v_actor;

  if p_month <= v_current_month then
   select array_agg(m order by m asc) into v_finished_months
   from (
    select to_char(v_month_date - make_interval(months => back), 'YYYY-MM') as m
    from unnest(array[3, 2, 1]) as back
   ) ms
   where m < v_current_month;

   if v_finished_months is not null and array_length(v_finished_months, 1) > 0 then
    with expense_rows as (
     select t.report_month, t.amount
     from public.transactions t
     where t.user_id = v_actor
      and t.report_month = any(v_finished_months)
      and t.type = 'expense'
      and not exists(select 1 from public.workflow_transactions w where w.transaction_id = t.id and w.user_id = t.user_id and w.kind = 'collection')
      and not exists(select 1 from public.installment_plans p where p.transaction_id = t.id and p.user_id = t.user_id and p.reporting_basis = 'billing')
     union all
     select s.report_month, s.amount
     from public.installment_plans p
     join public.installment_items s on s.plan_id = p.id and s.user_id = p.user_id
     join public.transactions t on t.id = p.transaction_id and t.user_id = p.user_id
     where p.user_id = v_actor
      and p.reporting_basis = 'billing'
      and s.report_month = any(v_finished_months)
      and t.type = 'expense'
    ),
    totals as (
     select report_month, coalesce(sum(round(amount * 100)::bigint), 0) as cents
     from expense_rows
     group by report_month
    )
    select coalesce(jsonb_agg(coalesce(tot.cents, 0) order by m.m asc), '[]'::jsonb)
    into v_spending_history
    from unnest(v_finished_months) as m(m)
    left join totals tot on tot.report_month = m.m;
   end if;
  end if;
 end if;

 if p_view = 'analysis' then
  v_prev_months := array[
   to_char(v_month_date - interval '1 month', 'YYYY-MM'),
   to_char(v_month_date - interval '2 months', 'YYYY-MM'),
   to_char(v_month_date - interval '3 months', 'YYYY-MM')
  ];
  with expense_rows as (
   select t.report_month, t.tag_ids, t.amount
   from public.transactions t
   where t.user_id = v_actor
    and t.report_month = any(v_prev_months)
    and t.type = 'expense'
    and not exists(select 1 from public.workflow_transactions w where w.transaction_id = t.id and w.user_id = t.user_id and w.kind = 'collection')
    and not exists(select 1 from public.installment_plans p where p.transaction_id = t.id and p.user_id = t.user_id and p.reporting_basis = 'billing')
   union all
   select s.report_month, t.tag_ids, s.amount
   from public.installment_plans p
   join public.installment_items s on s.plan_id = p.id and s.user_id = p.user_id
   join public.transactions t on t.id = p.transaction_id and t.user_id = p.user_id
   where p.user_id = v_actor
    and p.reporting_basis = 'billing'
    and s.report_month = any(v_prev_months)
    and t.type = 'expense'
  ),
  by_tag as (
   select e.report_month, tid, sum(e.amount) as total_amount
   from expense_rows e
   cross join lateral (select distinct u.tid from unnest(coalesce(e.tag_ids, '{}'::uuid[])) as u(tid)) t_ids
   group by e.report_month, tid
  )
  select coalesce(jsonb_agg(jsonb_build_object(
   'report_month', report_month,
   'tag_ids', jsonb_build_array(tid),
   'amount', to_char(total_amount, 'FM999999999990.00')
  )), '[]'::jsonb)
  into v_ideas_history
  from by_tag;
 end if;

 return jsonb_build_object(
  'transactions', v_tx_rows,
  'tx_overflow', v_tx_count > 5000,
  'collection_ids', v_collection_ids,
  'billing_plan_tx_ids', v_billing_plan_tx_ids,
  'installment_entries', v_installment_entries,
  'inst_overflow', v_inst_count > 5000,
  'categories', v_categories,
  'tag_budgets', v_tag_budgets,
  'tags', v_tags,
  'accounts', v_accounts,
  'upcoming_recurring', v_upcoming_recurring,
  'upcoming_installments', v_upcoming_installments,
  'needs_look', v_needs_look,
  'display_name', v_display_name,
  'spending_history', v_spending_history,
  'ideas_history', v_ideas_history
 );
end $$;

revoke all on function public.dashboard_month_payload(text, date, text) from public, anon, authenticated, service_role;
grant execute on function public.dashboard_month_payload(text, date, text) to authenticated;

-- 5. Single-round-trip RPC for /dashboard/reports (6-month wrap-up).
-- Aggregates 6 months of totals and the active month's top-3 tags in SQL
-- instead of paging up to 20,000 raw report rows to JS.
create or replace function public.wrap_up_summary(
 p_month text,
 p_today date
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
 v_actor uuid := (select auth.uid());
 v_month_date date;
 v_start_month text;
 v_months text[];
 v_quick_since date := (date_trunc('month', p_today) - interval '1 month')::date;
 v_reports jsonb;
 v_where jsonb;
 v_tag_count integer;
 v_notes text;
 v_pending_in_month integer;
 v_waiting_texts integer;
 v_unset_balances integer;
 v_overdue_bills integer;
begin
 if v_actor is null then
  raise exception 'Authentication required' using errcode = '28000';
 end if;
 if p_month is null or p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
  raise exception 'Valid month required' using errcode = '22023';
 end if;
 v_month_date := to_date(p_month || '-01', 'YYYY-MM-DD');
 select array_agg(to_char(v_month_date - make_interval(months => 5 - g), 'YYYY-MM') order by g asc)
 into v_months
 from generate_series(0, 5) as g;
 v_start_month := v_months[1];

 with report_rows as (
  select t.report_month, t.type, t.amount, t.personal_amount, t.attribution, t.review_status,
   case when exists(
    select 1 from public.workflow_transactions w
    where w.transaction_id = t.id and w.user_id = t.user_id and w.kind = 'collection'
   ) then 'collection' else 'transaction' end as report_kind
  from public.transactions t
  where t.user_id = v_actor
   and t.report_month >= v_start_month
   and t.report_month <= p_month
   and not exists(
    select 1 from public.installment_plans p
    where p.transaction_id = t.id and p.user_id = t.user_id and p.reporting_basis = 'billing'
   )
  union all
  select s.report_month, t.type, s.amount, s.personal_amount, t.attribution, t.review_status,
   'installment'::text as report_kind
  from public.installment_plans p
  join public.installment_items s on s.plan_id = p.id and s.user_id = p.user_id
  join public.transactions t on t.id = p.transaction_id and t.user_id = p.user_id
  where p.user_id = v_actor
   and p.reporting_basis = 'billing'
   and s.report_month >= v_start_month
   and s.report_month <= p_month
 ),
 grouped as (
  select report_month,
   coalesce(sum(round(amount * 100)::bigint) filter (where type = 'income' and report_kind <> 'collection'), 0) as income,
   coalesce(sum(round(amount * 100)::bigint) filter (where type = 'expense' and report_kind <> 'collection'), 0) as spending,
   coalesce(sum(round((case when attribution = 'personal' then amount else personal_amount end) * 100)::bigint) filter (where type = 'expense'), 0) as personal,
   coalesce(sum(round(amount * 100)::bigint) filter (where report_kind = 'collection'), 0) as collected,
   coalesce(sum(round(amount * 100)::bigint) filter (where type = 'transfer' and report_kind <> 'collection'), 0) as transfers,
   count(*)::integer as cnt,
   coalesce(bool_or(review_status = 'pending'), false) as has_pending
  from report_rows
  group by report_month
 )
 select coalesce(jsonb_agg(jsonb_build_object(
  'month', m.m,
  'income', coalesce(g.income, 0),
  'spending', coalesce(g.spending, 0),
  'personal', coalesce(g.personal, 0),
  'recoverable', coalesce(g.spending, 0) - coalesce(g.personal, 0),
  'collected', coalesce(g.collected, 0),
  'net', coalesce(g.income, 0) + coalesce(g.collected, 0) - coalesce(g.spending, 0),
  'transfers', coalesce(g.transfers, 0),
  'count', coalesce(g.cnt, 0),
  'attribution_status', case when coalesce(g.has_pending, false) then 'unreviewed' else 'reviewed' end
 ) order by m.m asc), '[]'::jsonb)
 into v_reports
 from unnest(v_months) as m(m)
 left join grouped g on g.report_month = m.m;

 select count(*) into v_tag_count from (select 1 from public.tags where user_id = v_actor limit 501) t;
 if v_tag_count <= 500 then
  with month_expenses as (
   select t.amount, t.tag_ids
   from public.transactions t
   where t.user_id = v_actor
    and t.report_month = p_month
    and t.type = 'expense'
    and not exists(select 1 from public.workflow_transactions w where w.transaction_id = t.id and w.user_id = t.user_id and w.kind = 'collection')
    and not exists(select 1 from public.installment_plans p where p.transaction_id = t.id and p.user_id = t.user_id and p.reporting_basis = 'billing')
   union all
   select s.amount, t.tag_ids
   from public.installment_plans p
   join public.installment_items s on s.plan_id = p.id and s.user_id = p.user_id
   join public.transactions t on t.id = p.transaction_id and t.user_id = p.user_id
   where p.user_id = v_actor
    and p.reporting_basis = 'billing'
    and s.report_month = p_month
    and t.type = 'expense'
  ),
  valid_tags as (
   select id, name from public.tags where user_id = v_actor
  ),
  tagged as (
   select vt.id, vt.name, round(e.amount * 100)::bigint as cents
   from month_expenses e
   cross join lateral (
    select distinct u.tid from unnest(coalesce(e.tag_ids, '{}'::uuid[])) as u(tid)
   ) u
   join valid_tags vt on vt.id = u.tid
   union all
   select null::uuid as id, 'No tag'::text as name, round(e.amount * 100)::bigint as cents
   from month_expenses e
   where not exists (
    select 1 from valid_tags vt where vt.id = any(coalesce(e.tag_ids, '{}'::uuid[]))
   )
  ),
  ranked as (
   select id, name, sum(cents)::bigint as amount, count(*)::integer as cnt
   from tagged
   group by id, name
   having sum(cents) > 0
   order by sum(cents) desc, name asc
   limit 3
  )
  select coalesce(jsonb_agg(jsonb_build_object(
   'id', id, 'name', name, 'amount', amount, 'count', cnt
  ) order by amount desc, name asc), '[]'::jsonb)
  into v_where
  from ranked;
 else
  v_where := null;
 end if;

 select coalesce(r.notes, '') into v_notes
 from public.retro_plans r
 where r.user_id = v_actor and r.month = p_month;
 v_notes := coalesce(v_notes, '');

 if p_month >= to_char(v_quick_since, 'YYYY-MM') then
  select count(*) into v_pending_in_month
  from public.transactions
  where user_id = v_actor and review_status = 'pending'
   and date >= v_month_date and date < (v_month_date + interval '1 month')::date;
 else
  select count(*) into v_pending_in_month
  from public.transactions
  where user_id = v_actor and report_month = p_month and review_status = 'pending';
 end if;

 select
  (select count(*) from public.quick_log_inbox where user_id = v_actor and state = 'needs_review')
  + (select count(*) from public.card_sms_inbox where user_id = v_actor and state = 'needs_review')
 into v_waiting_texts;

 select count(*) into v_unset_balances
 from public.accounts
 where user_id = v_actor and is_archived = false and opening_balance is null;

 select count(*) into v_overdue_bills
 from public.recurring_transactions
 where user_id = v_actor and is_active = true and next_date < p_today;

 return jsonb_build_object(
  'reports', v_reports,
  'where', v_where,
  'notes', v_notes,
  'loose', jsonb_build_object(
   'pending_in_month', v_pending_in_month,
   'waiting_texts', v_waiting_texts,
   'unset_balances', v_unset_balances,
   'overdue_bills', v_overdue_bills
  )
 );
end $$;

revoke all on function public.wrap_up_summary(text, date) from public, anon, authenticated, service_role;
grant execute on function public.wrap_up_summary(text, date) to authenticated;

commit;
