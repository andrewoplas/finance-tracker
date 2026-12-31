-- Widget links: GET /api/v1/spending/<link> also returns "categories", this
-- month's expenses up to today by tag (Food, Health, ...), highest first, at most
-- 8. Tags, because the ledger's categories are only "Fixed Expenses" and
-- "Spending". The other fields are unchanged.
-- PRIVACY: applying this shows tag names and amounts to anyone holding an existing link.
begin;
create or replace function public.spending_link_month_expenses(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare claim jsonb; v_owner uuid; v_today date:=(now() at time zone 'Asia/Manila')::date; v_month text; v_total numeric; v_count integer; v_income numeric; v_categories jsonb;
begin
 claim:=finance_private.claim_spending_link(p_token,'spending');
 if claim ? 'error' then return claim; end if;
 v_owner:=(claim->>'owner')::uuid;
 v_month:=to_char(v_today,'YYYY-MM');
 with counted as (
  select r.entry_type,(r.entry->>'amount')::numeric amount,
   -- One group per entry, so the groups add up to the expenses: its first tag that exists.
   case when r.entry_type='expense' then (select g.name from jsonb_array_elements_text(r.entry->'tag_ids') with ordinality x(id,n)
    join public.tags g on g.id=x.id::uuid and g.user_id=v_owner order by x.n limit 1) end tag
  from public.finance_report_rows r
  where r.user_id=v_owner and r.report_month=v_month
   and r.entry_type in ('expense','income') and r.entry->>'reversed_at' is null
   and coalesce(r.entry->>'report_kind','transaction')<>'collection'
   -- Only billing-basis installment items count by their bill; a regular
   -- expense's card bill_date does not change when it was spent.
   and (case when r.entry->>'report_kind'='installment' then r.entry->>'bill_date' else r.entry->>'date' end)::date<=v_today
 ), grouped as (
  select coalesce(tag,'Uncategorized') name,sum(amount) amount from counted where entry_type='expense'
  group by 1 order by 2 desc,1 limit 8
 )
 select coalesce(sum(amount) filter(where entry_type='expense'),0),count(*) filter(where entry_type='expense'),
  coalesce(sum(amount) filter(where entry_type='income'),0),
  (select coalesce(jsonb_agg(jsonb_build_object('name',g.name,'amount',to_char(g.amount,'FM999999999990.00')) order by g.amount desc,g.name),'[]') from grouped g)
  into v_total,v_count,v_income,v_categories from counted;
 return jsonb_build_object('result',jsonb_build_object('month',v_month,'through',v_today,'expenses',to_char(v_total,'FM999999999990.00'),'count',v_count,
  'income',to_char(v_income,'FM999999999990.00'),'categories',v_categories));
end $$;
revoke all on function public.spending_link_month_expenses(text) from public,anon,authenticated,service_role;
grant execute on function public.spending_link_month_expenses(text) to anon;
commit;
