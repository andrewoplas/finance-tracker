-- Secret spending links: a revocable URL that returns only this month's
-- expense total so far (for widgets and shortcuts that cannot send headers).
-- Anyone holding the link sees that one number, nothing else. Only SHA-256
-- hashes are stored; the link token alone selects the owner.
begin;
create table if not exists public.spending_links (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id),
 label text not null check(length(label) between 1 and 60),
 token_hash text not null unique check(token_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now(), revoked_at timestamptz,
 minute_start timestamptz not null default now(), minute_count integer not null default 0,
 day_start date not null default current_date, day_count integer not null default 0, last_used_at timestamptz
);
alter table public.spending_links enable row level security;
revoke all on public.spending_links from public,anon,authenticated,service_role;
create index if not exists spending_links_owner on public.spending_links(user_id,created_at);
-- Lets the month total read one owner's month without scanning their history.
create index if not exists transactions_user_report_month on public.transactions(user_id,report_month);

-- Signed-in owner lists, creates (hash only) and revokes their own links.
create or replace function public.manage_spending_link(p_action text,p_values jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); target public.spending_links; result jsonb;
begin
 if actor is null then raise exception 'Authentication required' using errcode='28000'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
 if p_action='list' then
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'label',l.label,'created_at',l.created_at,'last_used_at',l.last_used_at) order by l.created_at desc),'[]') into result
   from public.spending_links l where l.user_id=actor and l.revoked_at is null;
  return result;
 elsif p_action='create' then
  if jsonb_typeof(p_values) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_values) k where k not in ('label','token_hash'))
   or coalesce(p_values->>'token_hash','') !~ '^[a-f0-9]{64}$'
   or length(trim(coalesce(p_values->>'label',''))) not between 1 and 60 then raise exception 'Invalid link settings'; end if;
  if (select count(*) from public.spending_links l where l.user_id=actor and l.revoked_at is null)>=5 then raise exception 'Revoke an unused link before creating another'; end if;
  insert into public.spending_links(user_id,label,token_hash) values(actor,trim(p_values->>'label'),p_values->>'token_hash') returning * into target;
  return jsonb_build_object('id',target.id,'label',target.label,'created_at',target.created_at);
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

-- Public read for a link (anon key, no session). Returns this Manila month's
-- expense total up to today, counted like the monthly report's spending:
-- expenses in the month's report, not reversed, collections excluded,
-- installments on billing basis counted by their bill.
create or replace function public.spending_link_month_expenses(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l public.spending_links; v_today date:=(now() at time zone 'Asia/Manila')::date; v_month text; v_total numeric; v_count integer;
begin
 if p_token is null or p_token !~ '^ft_link_[a-f0-9]{64}$' then return jsonb_build_object('error','not_found'); end if;
 select * into l from public.spending_links s where s.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 if not found then return jsonb_build_object('error','not_found'); end if;
 select * into l from public.spending_links s where s.id=l.id for update;
 if l.revoked_at is not null then return jsonb_build_object('error','not_found'); end if;
 if l.minute_start<date_trunc('minute',now()) then l.minute_count:=0; end if;
 if l.day_start<>(now() at time zone 'UTC')::date then l.day_count:=0; end if;
 if l.minute_count>=60 or l.day_count>=2000 then return jsonb_build_object('error','rate_limited'); end if;
 update public.spending_links s set minute_start=date_trunc('minute',now()),minute_count=l.minute_count+1,
  day_start=(now() at time zone 'UTC')::date,day_count=l.day_count+1,last_used_at=now() where s.id=l.id;
 v_month:=to_char(v_today,'YYYY-MM');
 select coalesce(sum((r.entry->>'amount')::numeric),0),count(*) into v_total,v_count
  from public.finance_report_rows r
  where r.user_id=l.user_id and r.report_month=v_month
   and r.entry->>'type'='expense' and r.entry->>'reversed_at' is null
   and coalesce(r.entry->>'report_kind','transaction')<>'collection'
   -- Only billing-basis installment items count by their bill; a regular
   -- expense's card bill_date does not change when it was spent.
   and (case when r.entry->>'report_kind'='installment' then r.entry->>'bill_date' else r.entry->>'date' end)::date<=v_today;
 return jsonb_build_object('result',jsonb_build_object('month',v_month,'through',v_today,'expenses',to_char(v_total,'FM999999999990.00'),'count',v_count));
end $$;
revoke all on function public.spending_link_month_expenses(text) from public,anon,authenticated,service_role;
grant execute on function public.spending_link_month_expenses(text) to anon;
commit;
