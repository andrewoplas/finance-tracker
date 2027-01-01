-- Widget links: a third address, GET /api/v1/stats/<link>, returns what the Stats
-- page shows for a month or a year: income by category and spending by tag.
-- Adds one function and changes none.
-- PRIVACY: applying this shows tag and income category names with their totals, for
-- any month or year, to anyone holding an existing link. Never entries.
begin;
create function public.stats_link_totals(p_token text,p_period text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare claim jsonb; v_owner uuid; v_period text; v_from text; v_to text; v_result jsonb;
begin
 claim:=finance_private.claim_spending_link(p_token,'stats');
 if claim ? 'error' then return claim; end if;
 v_owner:=(claim->>'owner')::uuid;
 v_period:=coalesce(p_period,to_char(now() at time zone 'Asia/Manila','YYYY-MM'));
 if v_period !~ '^(19\d\d|20\d\d|2100)(-(0[1-9]|1[0-2]))?$' then return jsonb_build_object('error','invalid_period'); end if;
 v_from:=case when length(v_period)=4 then v_period||'-01' else v_period end;
 v_to:=case when length(v_period)=4 then v_period||'-12' else v_period end;
 with counted as (
  -- Same rows as the Stats page: no transfers, reversed entries or money paid back.
  select r.entry_type kind,(r.entry->>'amount')::numeric amount,
   -- One group per entry, so the groups add up: an expense's first tag that still exists.
   case when r.entry_type='expense' then (select g.id from jsonb_array_elements_text(r.entry->'tag_ids') with ordinality x(id,n)
     join public.tags g on g.id=x.id::uuid and g.user_id=v_owner order by x.n limit 1)
    else (select c.id from public.categories c where c.id=(r.entry->>'category_id')::uuid and c.user_id=v_owner) end group_id
  from public.finance_report_rows r
  where r.user_id=v_owner and r.report_month between v_from and v_to
   and r.entry_type in ('expense','income') and r.entry->>'reversed_at' is null
   and coalesce(r.entry->>'report_kind','transaction')<>'collection'
 ), grouped as (
  select kind,group_id,sum(amount) amount from counted group by 1,2 having sum(amount)>0
 ), named as (
  select g.kind,g.amount,coalesce(t.name,c.name,case when g.kind='expense' then 'No tag' else 'No category' end) name
  from grouped g
  left join public.tags t on g.kind='expense' and t.id=g.group_id
  left join public.categories c on g.kind='income' and c.id=g.group_id
 ), sides as (
  select k.kind,jsonb_build_object(
   'total',to_char(coalesce(sum(n.amount),0),'FM999999999990.00'),
   'groups',coalesce(jsonb_agg(jsonb_build_object('name',n.name,'amount',to_char(n.amount,'FM999999999990.00'))
    order by n.amount desc,n.name) filter(where n.name is not null),'[]'::jsonb)) side
  from (values('expense'),('income')) k(kind) left join named n on n.kind=k.kind group by k.kind
 )
 select jsonb_build_object('period',v_period,
  'income',(select side from sides where kind='income'),'spent',(select side from sides where kind='expense')) into v_result;
 return jsonb_build_object('result',v_result);
end $$;
revoke all on function public.stats_link_totals(text,text) from public,anon,authenticated,service_role;
grant execute on function public.stats_link_totals(text,text) to anon;
commit;
