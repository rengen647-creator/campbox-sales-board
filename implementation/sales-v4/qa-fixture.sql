-- Synthetic database, run only in isolated CI.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated,anon;
grant execute on function auth.uid() to authenticated,anon;
insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
create function public.is_manager() returns boolean language sql stable as $$ select auth.uid()='00000000-0000-0000-0000-000000000001'::uuid $$;
create table public.salary_clients(id uuid primary key,client_name text,active boolean not null default true);
create table public.salary_contracts(id uuid primary key,client_id uuid references public.salary_clients(id),status text not null,signed_date date,terminated_date date);
create table public.salary_contract_pauses(id uuid primary key,contract_id uuid references public.salary_contracts(id),pause_start date,resumed_at date);
create table public.sales_finance_charges(id uuid primary key default gen_random_uuid(),contract_id uuid references public.salary_contracts(id),month date,product_type text,amount numeric(14,2),due_date date,note text,created_by uuid,unique(contract_id,month,product_type));
grant select,insert,update,delete on public.sales_finance_charges to authenticated;
insert into public.salary_clients values('10000000-0000-0000-0000-000000000001','Test',true);
insert into public.salary_contracts values('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','active','2020-01-01',null);
