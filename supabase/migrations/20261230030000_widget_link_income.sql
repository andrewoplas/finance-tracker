-- Widget links: GET /api/v1/spending/<link> also returns "income", this Manila
-- month's income up to today. Same definition as the monthly report: income
-- entries, so no transfers, without money collected back from others.
-- "expenses", "count" and the other fields are unchanged.
-- PRIVACY: applying this shows income to anyone holding an existing link.
begin;
create or replace function public.spending_link_month_expenses(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare claim jsonb; v_owner uuid; v_today date:=(now() at time zone 'Asia/Manila')::date; v_month text; v_total numeric; v_count integer; v_income numeric;
begin
 claim:=finance_private.claim_spending_link(p_token,'spending');
 if claim ? 'error' then return claim; end if;
 v_owner:=(claim->>'owner')::uuid;
 v_month:=to_char(v_today,'YYYY-MM');
 select coalesce(sum((r.entry->>'amount')::numeric) filter(where r.entry_type='expense'),0),count(*) filter(where r.entry_type='expense'),
  coalesce(sum((r.entry->>'amount')::numeric) filter(where r.entry_type='income'),0) into v_total,v_count,v_income
  from public.finance_report_rows r
  where r.user_id=v_owner and r.report_month=v_month
   and r.entry_type in ('expense','income') and r.entry->>'reversed_at' is null
   and coalesce(r.entry->>'report_kind','transaction')<>'collection'
   -- Only billing-basis installment items count by their bill; a regular
   -- expense's card bill_date does not change when it was spent.
   and (case when r.entry->>'report_kind'='installment' then r.entry->>'bill_date' else r.entry->>'date' end)::date<=v_today;
 return jsonb_build_object('result',jsonb_build_object('month',v_month,'through',v_today,'expenses',to_char(v_total,'FM999999999990.00'),'count',v_count,
  'income',to_char(v_income,'FM999999999990.00')));
end $$;
revoke all on function public.spending_link_month_expenses(text) from public,anon,authenticated,service_role;
grant execute on function public.spending_link_month_expenses(text) to anon;
commit;
