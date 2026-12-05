-- One failing schedule (e.g. a transfer without a destination, or a schedule
-- on an archived account) used to roll back the whole cron run, so nobody's
-- recurring expenses posted. Each schedule now runs in its own subtransaction;
-- a failure skips that schedule for this run and the rest still post.
-- Function-only change: no rows are modified.
begin;
create or replace function public.process_due_recurring() returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; n integer:=0; as_of timestamp:=(now() at time zone 'Asia/Manila'); due date;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('finance-recurring-worker',0)) then return 0; end if;
 for r in select id,user_id from public.recurring_transactions where is_active and next_date<=as_of::date order by user_id,id limit 100 loop
  perform pg_advisory_xact_lock(hashtextextended(r.user_id::text,0));
  begin
   loop
    select next_date into due from public.recurring_transactions where id=r.id and is_active and next_date+coalesce(next_time,time '00:00')<=as_of;
    exit when not found or n>=100;
    perform public.post_recurring_occurrence(r.user_id,r.id,due,as_of);
    n:=n+1;
   end loop;
  exception when others then
   -- Only the schedule id and SQLSTATE; never amounts or descriptions.
   raise warning 'recurring schedule % skipped (%)', r.id, sqlstate;
  end;
  exit when n>=100;
 end loop;
 return n;
end $$;
revoke all on function public.process_due_recurring() from public,anon,authenticated,service_role;
commit;
