-- Monthly spending limits per tag (Budget page). Additive: creates one table and
-- touches no existing table. Safe to run more than once.
-- A budget applies to every month (no start date). The composite foreign key to
-- tags(user_id,id) means a budget can only point at a tag owned by the same user,
-- even for privileged writers; deleting the tag (or the user) removes its budget.
-- The unique (user_id,tag_id) index also serves that cascade lookup, so no extra index.
begin;
create table if not exists public.tag_budgets (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 tag_id uuid not null,
 amount numeric(12,2) not null check(amount>0 and amount<10000000000),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint tag_budgets_owner_tag unique(user_id,tag_id),
 constraint tag_budgets_tag_owner foreign key(user_id,tag_id) references public.tags(user_id,id) on delete cascade
);

create or replace function public.touch_tag_budget() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
 if new.user_id<>old.user_id then raise exception 'Owner is immutable'; end if;
 new.updated_at:=now();
 return new;
end $$;
revoke all on function public.touch_tag_budget() from public,anon,authenticated,service_role;
drop trigger if exists touch_tag_budget on public.tag_budgets;
create trigger touch_tag_budget before update on public.tag_budgets for each row execute function public.touch_tag_budget();

alter table public.tag_budgets enable row level security;
drop policy if exists owner_read on public.tag_budgets;
drop policy if exists owner_create on public.tag_budgets;
drop policy if exists owner_update on public.tag_budgets;
drop policy if exists owner_delete on public.tag_budgets;
create policy owner_read on public.tag_budgets for select to authenticated using((select auth.uid())=user_id);
create policy owner_create on public.tag_budgets for insert to authenticated with check((select auth.uid())=user_id);
create policy owner_update on public.tag_budgets for update to authenticated using((select auth.uid())=user_id) with check((select auth.uid())=user_id);
create policy owner_delete on public.tag_budgets for delete to authenticated using((select auth.uid())=user_id);
revoke all on public.tag_budgets from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.tag_budgets to authenticated;
commit;
