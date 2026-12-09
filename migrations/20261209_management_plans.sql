-- Independent manager planning, without changing operational targets or payroll.
create table public.sales_v4_management_plans (
 year integer not null check(year between 2000 and 2100),
 month_no integer not null check(month_no between 0 and 12),
 value integer not null check(value between 0 and 100000),
 updated_by uuid not null default auth.uid() references public.profiles(id),
 updated_at timestamptz not null default now(),
 primary key(year,month_no)
);
alter table public.sales_v4_management_plans enable row level security;
revoke all on public.sales_v4_management_plans from public,anon,authenticated;
grant select,insert,update on public.sales_v4_management_plans to authenticated;
create policy management_plan_read on public.sales_v4_management_plans for select to authenticated using ((select public.is_manager()));
create policy management_plan_insert on public.sales_v4_management_plans for insert to authenticated with check ((select public.is_manager()) and updated_by=(select auth.uid()));
create policy management_plan_update on public.sales_v4_management_plans for update to authenticated using ((select public.is_manager())) with check ((select public.is_manager()) and updated_by=(select auth.uid()));
