-- SALES V4 staging schema. DO NOT apply to production until QA + backup.
-- No writes to existing salary_* or sales_finance_charges tables.
begin;
create table public.sales_v4_billing_terms (
 contract_id uuid not null references public.salary_contracts(id) on delete restrict,
 effective_month date not null check(extract(day from effective_month)=1),
 billing_start date not null,
 type text not null check(type in ('fixed','percent_min')),
 minimum_cents bigint not null check(minimum_cents between 0 and 99999999999999),
 rate_bps integer not null check(rate_bps between 0 and 10000),
 vat_bps integer not null check(vat_bps between 0 and 10000),
 suspended boolean not null default false,
 note text not null default '',
 updated_at timestamptz not null default now(),
 primary key(contract_id,effective_month)
);
create table public.sales_v4_client_crm (
 client_id uuid primary key references public.salary_clients(id) on delete restrict,
 bitrix_campbox text check(bitrix_campbox is null or (length(bitrix_campbox)<=2048 and bitrix_campbox ~ '^https://[^[:space:]]+$')),
 bitrix_travelline text check(bitrix_travelline is null or (length(bitrix_travelline)<=2048 and bitrix_travelline ~ '^https://[^[:space:]]+$')),
 updated_at timestamptz not null default now()
);
create table public.sales_v4_product_status (
 client_id uuid not null references public.salary_clients(id) on delete restrict,
 product_type text not null check(product_type in ('campbox','site','comfort_booking','order_management','maps','acquiring','site_support')),
 status text not null check(status in ('unknown','not_offered','offered','connecting','connected','disconnected')),
 connected_on date,
 note text not null default '',
 updated_at timestamptz not null default now(),
 primary key(client_id,product_type)
);
create table public.sales_v4_registers (
 month date primary key check(extract(day from month)=1),
 version uuid not null unique default gen_random_uuid(),
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 created_at timestamptz not null default now(),
 created_by uuid references auth.users(id)
);
create table public.sales_v4_audit (
 id bigint generated always as identity primary key,
 entity text not null, action text not null,
 old_data jsonb, new_data jsonb,
 actor_id uuid, created_at timestamptz not null default now()
);
create schema if not exists sales_v4_private;
revoke all on schema sales_v4_private from public,anon,authenticated;
create function sales_v4_private.audit_change() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 insert into public.sales_v4_audit(entity,action,old_data,new_data,actor_id)
 values(TG_TABLE_NAME,TG_OP,case when TG_OP='UPDATE' then to_jsonb(OLD) else null end,to_jsonb(NEW),auth.uid());
 return NEW;
end $$;
revoke all on function sales_v4_private.audit_change() from public,anon,authenticated;
do $$
declare t text;
begin
 foreach t in array array['sales_v4_billing_terms','sales_v4_client_crm','sales_v4_product_status','sales_v4_registers','sales_v4_audit'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy manager_read on public.%I for select to authenticated using ((select public.is_manager()))',t);
  if t not in ('sales_v4_audit') then
   execute format('grant insert on public.%I to authenticated',t);
   execute format('create policy manager_insert on public.%I for insert to authenticated with check ((select public.is_manager()))',t);
   execute format('create trigger v4_audit after insert or update on public.%I for each row execute function sales_v4_private.audit_change()',t);
  end if;
  if t in ('sales_v4_billing_terms','sales_v4_client_crm','sales_v4_product_status') then
   execute format('grant update on public.%I to authenticated',t);
   execute format('create policy manager_update on public.%I for update to authenticated using ((select public.is_manager())) with check ((select public.is_manager()))',t);
  end if;
 end loop;
end $$;
-- Draft creation is atomic and idempotent. Only closed months; no ledger writes.
create function public.sales_v4_generate_register(p_month date) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare v uuid:=gen_random_uuid(); result jsonb; last_day date; m text;
begin
 if current_user <> 'postgres' and not coalesce(public.is_manager(),false) then raise exception 'Forbidden' using errcode='42501'; end if;
 if p_month is null or extract(day from p_month)<>1 or p_month>=date_trunc('month',now() at time zone 'Europe/Moscow')::date then raise exception 'Only closed months are supported'; end if;
 last_day:=(p_month+interval '1 month')::date; m:=to_char(p_month,'YYYY-MM');
 perform pg_advisory_xact_lock(hashtext('sales_v4_register:'||m));
 select payload into result from public.sales_v4_registers where month=p_month;
 if found then return result; end if;
 with candidates as (
 select c.id contract_id,c.client_id,t.type,t.minimum_cents,t.vat_bps,
 case
 when exists(select 1 from public.sales_finance_charges f where f.contract_id=c.id and f.month=p_month and f.product_type='campbox') then 'existing_charge'
 when c.status<>'active' or not cl.active then 'inactive_or_historical_review'
 when c.signed_date is null then 'missing_signed_date'
 when c.signed_date>=last_day then 'not_started'
 when t.contract_id is null then 'missing_billing_start'
 when t.billing_start>=last_day then 'not_started'
 when greatest(t.billing_start,c.signed_date)>p_month then 'partial_month_review'
 when t.suspended then 'suspended'
 when exists(select 1 from public.salary_contract_pauses p where p.contract_id=c.id and p.pause_start<last_day and (p.resumed_at is null or p.resumed_at>p_month)) then 'pause_review'
 when (select count(*) from public.salary_contracts k where k.client_id=c.client_id and k.status='active')>1 then 'multiple_active_contracts_review'
 else null end reason
 from public.salary_contracts c join public.salary_clients cl on cl.id=c.client_id
 left join lateral (select * from public.sales_v4_billing_terms b where b.contract_id=c.id and b.effective_month<=p_month order by b.effective_month desc limit 1) t on true
 ), calc as (
 select *,round(minimum_cents::numeric*vat_bps/10000)::bigint as vat_cents from candidates
 )
 select jsonb_build_object('month',m,'version',v::text,
 'rows',coalesce(jsonb_agg(jsonb_build_object('contract_id',contract_id,'client_id',client_id,'month',m,'version',v::text,'base_cents',minimum_cents,'vat_bps',vat_bps,'vat_cents',vat_cents,'total_cents',minimum_cents+vat_cents,'basis',case when type='fixed' then 'fixed' else 'minimum_pending_turnover' end) order by contract_id) filter(where reason is null),'[]'::jsonb),
 'excluded',coalesce(jsonb_agg(jsonb_build_object('contract_id',contract_id,'client_id',client_id,'reason',reason) order by contract_id) filter(where reason is not null),'[]'::jsonb)) into result from calc;
 insert into public.sales_v4_registers(month,version,payload,created_by) values(p_month,v,result,auth.uid());
 return result;
end $$;
revoke all on function public.sales_v4_generate_register(date) from public,anon,authenticated;
grant execute on function public.sales_v4_generate_register(date) to authenticated;
commit;
-- Intentionally separate: after staging QA, schedule as postgres, UTC 04:00 on day 1.
-- select cron.schedule('sales-v4-draft-monthly','0 4 1 * *',
-- $$select public.sales_v4_generate_register((date_trunc('month',now() at time zone 'Europe/Moscow')-interval '1 month')::date);$$);
-- No approval, final ledger integration or cron activation in this script.
