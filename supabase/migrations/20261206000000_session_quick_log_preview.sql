-- In-app shorthand preview for the signed-in user ("+" sheet).
-- Read-only: runs the same private parser as ChatGPT/quick-log (learned
-- account/category/tag defaults) for auth.uid(). It writes nothing; saving goes
-- through commit_financial_operation as before. No keys, rows or grants to anon.
begin;
create or replace function public.preview_quick_log(p_text text, p_date date default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid();
begin
 if actor is null then return jsonb_build_object('error','unauthorized'); end if;
 if p_text is null or length(trim(p_text)) = 0 or octet_length(p_text) > 1000 then return jsonb_build_object('error','invalid_input'); end if;
 return finance_private.parse_quick_log(p_text, actor, coalesce(p_date, (now() at time zone 'Asia/Manila')::date));
end $$;
revoke all on function public.preview_quick_log(text,date) from public, anon, service_role;
grant execute on function public.preview_quick_log(text,date) to authenticated;
commit;
