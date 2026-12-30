-- Every widget link opens both the month's total and the budgets, at Drew's
-- request (30 Dec 2026), so one token works in both addresses. Links stay
-- read-only, revocable and rate limited, and still never show entries.
-- spending_links.scope and p_scope are kept but no longer limit anything.
-- Otherwise identical to 20261229000000.
begin;
create or replace function finance_private.claim_spending_link(p_token text,p_scope text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l public.spending_links;
begin
 if p_token is null or p_token !~ '^ft_link_[a-f0-9]{64}$' then return jsonb_build_object('error','not_found'); end if;
 select * into l from public.spending_links s where s.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
 if not found or l.revoked_at is not null then return jsonb_build_object('error','not_found'); end if;
 if l.minute_start<date_trunc('minute',now()) then l.minute_count:=0; end if;
 if l.day_start<>(now() at time zone 'UTC')::date then l.day_count:=0; end if;
 if l.minute_count>=60 or l.day_count>=2000 then return jsonb_build_object('error','rate_limited'); end if;
 update public.spending_links s set minute_start=date_trunc('minute',now()),minute_count=l.minute_count+1,
  day_start=(now() at time zone 'UTC')::date,day_count=l.day_count+1,last_used_at=now() where s.id=l.id;
 return jsonb_build_object('owner',l.user_id);
end $$;
revoke all on function finance_private.claim_spending_link(text,text) from public,anon,authenticated,service_role;
commit;
