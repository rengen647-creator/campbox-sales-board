-- SALES V4 staging schema. DO NOT apply to production until QA + backup.
-- Approval writes only explicit CampBox obligations, not receipts or motivation.
begin;
create table public.sales_v4_billing_terms (
 contract_id uuid not null references public.salary_contracts(id) on delete restrict,
 effective_month date not null check(extract(day from effective_month)=1),
 billing_start date not null,
 type text not null check(type in ('fixed','percent_min','percent_only')),
 constraint sales_v4_percent_only_no_minimum check(type<>'percent_only' or minimum_cents=0),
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
 provider_name text not null default '' check(char_length(provider_name)<=160),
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
create table public.sales_v4_register_revisions (
 revision bigint generated always as identity primary key,
 month date not null references public.sales_v4_registers(month) on delete restrict,
 version uuid not null unique,
 parent_version uuid not null,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 changes jsonb not null check(jsonb_typeof(changes)='array'),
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
 foreach t in array array['sales_v4_billing_terms','sales_v4_client_crm','sales_v4_product_status','sales_v4_registers','sales_v4_register_revisions','sales_v4_audit'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy manager_read on public.%I for select to authenticated using ((select public.is_manager()))',t);
  if t not in ('sales_v4_audit','sales_v4_registers','sales_v4_register_revisions') then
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
create function sales_v4_private.generate_register(p_month date,p_refresh boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v uuid:=gen_random_uuid(); result jsonb; previous jsonb; last_day date; m text;
begin
 if not (session_user='postgres' and auth.uid() is null) and not coalesce(public.is_manager(),false) then raise exception 'Forbidden' using errcode='42501'; end if;
 if p_month is null or extract(day from p_month)<>1 or p_month>=date_trunc('month',now() at time zone 'Europe/Moscow')::date then raise exception 'Only closed months are supported'; end if;
 last_day:=(p_month+interval '1 month')::date; m:=to_char(p_month,'YYYY-MM');
 perform pg_advisory_xact_lock(hashtext('sales_v4_register:'||m));
 select payload into result from public.sales_v4_registers where month=p_month;
 if found then
  previous:=coalesce((select payload from public.sales_v4_register_revisions where month=p_month order by revision desc limit 1),result);
  if p_refresh is distinct from true then return previous; end if;
  if exists(select 1 from public.sales_v4_closed_months where month=p_month) then raise exception 'Month already closed'; end if;
 end if;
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
 'rows',coalesce(jsonb_agg(jsonb_build_object('contract_id',contract_id,'client_id',client_id,'month',m,'version',v::text,'base_cents',minimum_cents,'vat_bps',vat_bps,'vat_cents',vat_cents,'total_cents',minimum_cents+vat_cents,'basis',case when type='fixed' then 'fixed' when type='percent_only' then 'percent_pending_turnover' else 'minimum_pending_turnover' end) order by contract_id) filter(where reason is null),'[]'::jsonb),
 'excluded',coalesce(jsonb_agg(jsonb_build_object('contract_id',contract_id,'client_id',client_id,'reason',reason) order by contract_id) filter(where reason is not null),'[]'::jsonb)) into result from calc;
 if previous is null then
  insert into public.sales_v4_registers(month,version,payload,created_by) values(p_month,v,result,auth.uid());
 else
  insert into public.sales_v4_register_revisions(month,version,parent_version,payload,changes,created_by)
  values(p_month,v,(previous->>'version')::uuid,result,'[]'::jsonb,auth.uid());
 end if;
 return result;
end $$;
-- The private functions are the only application path to register inserts.
grant usage on schema sales_v4_private to authenticated;
revoke all on function sales_v4_private.generate_register(date,boolean) from public,anon,authenticated;
grant execute on function sales_v4_private.generate_register(date,boolean) to authenticated;
create function public.sales_v4_generate_register(p_month date,p_refresh boolean default false) returns jsonb
language sql security invoker set search_path='' as $$
 select sales_v4_private.generate_register(p_month,p_refresh)
$$;
revoke all on function public.sales_v4_generate_register(date,boolean) from public,anon,authenticated;
grant execute on function public.sales_v4_generate_register(date,boolean) to authenticated;

create function sales_v4_private.apply_corrections(p_month date,p_version uuid,p_changes jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare old_doc jsonb; new_doc jsonb; new_version uuid:=gen_random_uuid(); change_count integer; found_count integer; m text;
begin
 if auth.uid() is null or not coalesce(public.is_manager(),false) then raise exception 'Forbidden' using errcode='42501'; end if;
 if p_month is null or extract(day from p_month)<>1 or p_version is null or p_changes is null or jsonb_typeof(p_changes)<>'array' then raise exception 'Invalid input'; end if;
 change_count:=jsonb_array_length(p_changes);
 if change_count<1 or change_count>10000 then raise exception 'Invalid correction count'; end if;
 m:=to_char(p_month,'YYYY-MM');
 perform pg_advisory_xact_lock(hashtext('sales_v4_register:'||m));
 select payload into old_doc from public.sales_v4_registers where month=p_month;
 if not found then raise exception 'Register not found'; end if;
 old_doc:=coalesce((select payload from public.sales_v4_register_revisions where month=p_month order by revision desc limit 1),old_doc);
 if exists(select 1 from public.sales_v4_closed_months where month=p_month) then raise exception 'Month already closed'; end if;
 if old_doc->>'version' is distinct from p_version::text then raise exception 'Register version changed; export again'; end if;
 if exists(select 1 from jsonb_array_elements(p_changes) x
  where jsonb_typeof(x) is distinct from 'object'
  or jsonb_typeof(x->'contract_id') is distinct from 'string'
  or jsonb_typeof(x->'reason') is distinct from 'string'
  or length(btrim(x->>'reason')) not between 1 and 2000
  or jsonb_typeof(x->'new_base_cents') is distinct from 'number'
  or jsonb_typeof(x->'old_base_cents') is distinct from 'number'
 ) then raise exception 'Invalid correction fields'; end if;
 if exists(select 1 from jsonb_array_elements(p_changes) x
 where (x->>'new_base_cents')::numeric not between 0 and 99999999999999
 or trunc((x->>'new_base_cents')::numeric)<>(x->>'new_base_cents')::numeric
 ) then raise exception 'Invalid amount'; end if;
 if (select count(distinct x->>'contract_id') from jsonb_array_elements(p_changes) x)<>change_count then raise exception 'Duplicate correction'; end if;
 select count(*) into found_count from jsonb_array_elements(p_changes) x
 join jsonb_array_elements(old_doc->'rows') r on r->>'contract_id'=x->>'contract_id'
 where r->>'client_id'=x->>'client_id' and (r->>'base_cents')::numeric=(x->>'old_base_cents')::numeric
 and ((x->>'new_base_cents')::numeric<>(x->>'old_base_cents')::numeric or r->>'basis'='percent_pending_turnover')
 and (x->>'new_base_cents')::numeric+round((x->>'new_base_cents')::numeric*(r->>'vat_bps')::numeric/10000)<=99999999999999;
 if found_count<>change_count then raise exception 'Unknown row, stale amount or invalid total'; end if;
 select jsonb_set(jsonb_set(old_doc,'{version}',to_jsonb(new_version::text)),'{rows}',coalesce(jsonb_agg(
  case when x is null then r||jsonb_build_object('version',new_version::text)
  else r||jsonb_build_object('version',new_version::text,'base_cents',(x->>'new_base_cents')::bigint,
   'vat_cents',round((x->>'new_base_cents')::numeric*(r->>'vat_bps')::numeric/10000)::bigint,
   'total_cents',(x->>'new_base_cents')::bigint+round((x->>'new_base_cents')::numeric*(r->>'vat_bps')::numeric/10000)::bigint,
   'basis','corrected','correction_reason',btrim(x->>'reason')) end order by r->>'contract_id'),'[]'::jsonb)) into new_doc
 from jsonb_array_elements(old_doc->'rows') r
 left join jsonb_array_elements(p_changes) x on r->>'contract_id'=x->>'contract_id';
 insert into public.sales_v4_register_revisions(month,version,parent_version,payload,changes,created_by)
 values(p_month,new_version,p_version,new_doc,p_changes,auth.uid());
 return new_doc;
end $$;
revoke all on function sales_v4_private.apply_corrections(date,uuid,jsonb) from public,anon,authenticated;
grant execute on function sales_v4_private.apply_corrections(date,uuid,jsonb) to authenticated;
create function public.sales_v4_apply_corrections(p_month date,p_version uuid,p_changes jsonb) returns jsonb
language sql security invoker set search_path='' as $$
 select sales_v4_private.apply_corrections(p_month,p_version,p_changes)
$$;
revoke all on function public.sales_v4_apply_corrections(date,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.sales_v4_apply_corrections(date,uuid,jsonb) to authenticated;
create table public.sales_v4_closed_months (
 month date primary key references public.sales_v4_registers(month) on delete restrict,
 version uuid not null, due_date date not null, row_count integer not null,
 total_cents bigint not null, closed_by uuid not null references auth.users(id),
 closed_at timestamptz not null default now()
);
alter table public.sales_v4_closed_months enable row level security;
revoke all on public.sales_v4_closed_months from public,anon,authenticated;
grant select on public.sales_v4_closed_months to authenticated;
create policy manager_read on public.sales_v4_closed_months for select to authenticated using ((select public.is_manager()));
-- Freeze CampBox ledger rows in a v4 closed month, including legacy UI writes.
create function sales_v4_private.guard_closed_charge() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if TG_OP <> 'INSERT' then
  perform pg_advisory_xact_lock(hashtext('sales_v4_register:'||to_char(OLD.month,'YYYY-MM')));
  if OLD.product_type='campbox' and exists(select 1 from public.sales_v4_closed_months where month=OLD.month) then raise exception 'CampBox month is closed'; end if;
 end if;
 if TG_OP <> 'DELETE' then
  perform pg_advisory_xact_lock(hashtext('sales_v4_register:'||to_char(NEW.month,'YYYY-MM')));
  if NEW.product_type='campbox' and exists(select 1 from public.sales_v4_closed_months where month=NEW.month) then raise exception 'CampBox month is closed'; end if;
  return NEW;
 end if;
 return OLD;
end $$;
revoke all on function sales_v4_private.guard_closed_charge() from public,anon,authenticated;
create trigger sales_v4_guard_closed before insert or update or delete on public.sales_finance_charges for each row execute function sales_v4_private.guard_closed_charge();

create function sales_v4_private.approve_register(p_month date,p_version uuid,p_due_date date,p_ack boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare doc jsonb; n integer; amount bigint; existing public.sales_v4_closed_months%rowtype;
begin
 if auth.uid() is null or not coalesce(public.is_manager(),false) then raise exception 'Forbidden' using errcode='42501'; end if;
 if p_ack is distinct from true or p_month is null or p_version is null or p_due_date is null or p_due_date<p_month then raise exception 'Review and payment deadline required'; end if;
 perform pg_advisory_xact_lock(hashtext('sales_v4_register:'||to_char(p_month,'YYYY-MM')));
 select * into existing from public.sales_v4_closed_months where month=p_month;
 if found then
  if existing.version=p_version and existing.due_date=p_due_date then return to_jsonb(existing); end if;
  raise exception 'Month already closed';
 end if;
 select payload into doc from public.sales_v4_registers where month=p_month;
 if not found then raise exception 'Register not found'; end if;
 doc:=coalesce((select payload from public.sales_v4_register_revisions where month=p_month order by revision desc limit 1),doc);
 if doc->>'version' is distinct from p_version::text then raise exception 'Stale register'; end if;
 n:=jsonb_array_length(doc->'rows');
 if n=0 then raise exception 'Empty register'; end if;
 if exists(select 1 from jsonb_array_elements(doc->'rows') r where r->>'basis'='percent_pending_turnover') then raise exception 'Percent-only rows require turnover reconciliation before approval'; end if;
 -- All unresolved exclusions need a separately recorded manual charge before approval.
 if exists(select 1 from jsonb_array_elements(doc->'excluded') x
 where x->>'reason' in ('missing_signed_date','missing_billing_start','partial_month_review','pause_review','multiple_active_contracts_review','inactive_or_historical_review')
 and exists(select 1 from public.salary_contracts c where c.id=(x->>'contract_id')::uuid and (c.signed_date is null or c.signed_date < (p_month+interval '1 month')::date) and (c.terminated_date is null or c.terminated_date>=p_month) and c.status<>'terminated')
 and not exists(select 1 from public.sales_finance_charges f where f.contract_id=(x->>'contract_id')::uuid and f.month=p_month and f.product_type='campbox')) then raise exception 'Unresolved exclusions: check manual charges or regenerate before closing'; end if;
 if exists(select 1 from jsonb_array_elements(doc->'rows') r
 left join public.salary_contracts c on c.id=(r->>'contract_id')::uuid and c.client_id=(r->>'client_id')::uuid
 where c.id is null or exists(select 1 from public.sales_finance_charges f where f.contract_id=c.id and f.month=p_month and f.product_type='campbox')) then raise exception 'Contract changed or charge already exists; reconcile first'; end if;
 select sum((r->>'total_cents')::bigint) into amount from jsonb_array_elements(doc->'rows') r;
 insert into public.sales_finance_charges(contract_id,month,product_type,amount,due_date,note,created_by)
 select (r->>'contract_id')::uuid,p_month,'campbox',(r->>'total_cents')::numeric/100,p_due_date,
 'Sales V4: '||p_version::text||' / '||coalesce(r->>'correction_reason',r->>'basis'),auth.uid()
 from jsonb_array_elements(doc->'rows') r;
 insert into public.sales_v4_closed_months(month,version,due_date,row_count,total_cents,closed_by)
 values(p_month,p_version,p_due_date,n,amount,auth.uid()) returning * into existing;
 return to_jsonb(existing);
end $$;
revoke all on function sales_v4_private.approve_register(date,uuid,date,boolean) from public,anon,authenticated;
grant execute on function sales_v4_private.approve_register(date,uuid,date,boolean) to authenticated;
create function public.sales_v4_approve_register(p_month date,p_version uuid,p_due_date date,p_ack boolean) returns jsonb
language sql security invoker set search_path='' as $$
 select sales_v4_private.approve_register(p_month,p_version,p_due_date,p_ack)
$$;
revoke all on function public.sales_v4_approve_register(date,uuid,date,boolean) from public,anon,authenticated;
grant execute on function public.sales_v4_approve_register(date,uuid,date,boolean) to authenticated;
commit;
-- Intentionally separate: after staging QA, schedule as postgres, UTC 04:00 on day 1.
-- select cron.schedule('sales-v4-draft-monthly','0 4 1 * *',
-- $$select public.sales_v4_generate_register((date_trunc('month',now() at time zone 'Europe/Moscow')-interval '1 month')::date);$$);
-- Cron activation deliberately separate.
