-- Additive, isolated product deals. No changes to existing camps, contracts, payments or RLS.
begin;
create table public.salary_product_sales (
 id uuid primary key default gen_random_uuid(),
 client_id uuid references public.salary_clients(id) on delete restrict,
 client_name text not null check(length(btrim(client_name)) between 1 and 250),
 seller_id uuid not null references public.profiles(id) on delete restrict,
 product_type text not null check(product_type in ('order_management','comfort_booking')),
 deal_ref text not null check(length(btrim(deal_ref)) between 1 and 150),
 connected_on date not null,
 created_by uuid not null default auth.uid() references auth.users(id),
 created_at timestamptz not null default now()
);
create unique index salary_product_sales_deal_unique on public.salary_product_sales (lower(btrim(client_name)),product_type,lower(regexp_replace(btrim(deal_ref),'[[:space:]]+','','g')));
create index salary_product_sales_seller_idx on public.salary_product_sales(seller_id);
create index salary_product_sales_client_idx on public.salary_product_sales(client_id);
create table public.salary_product_sale_entries (
 id uuid primary key default gen_random_uuid(),
 sale_id uuid not null references public.salary_product_sales(id) on delete restrict,
 kind text not null check(kind in ('invoice','payment')),
 entry_date date not null,
 due_date date,
 amount numeric(14,2) not null check(amount>0),
 external_ref text not null check(length(btrim(external_ref)) between 1 and 150),
 status text not null default 'confirmed' check(status in ('confirmed','paid','excluded')),
 comment text not null default '' check(length(comment)<=1000),
 created_by uuid not null default auth.uid() references auth.users(id),
 created_at timestamptz not null default now(),
 check((kind='invoice' and status<>'paid' and (due_date is null or due_date>=entry_date)) or (kind='payment' and due_date is null))
);
create unique index salary_product_sale_entries_ref_unique on public.salary_product_sale_entries(sale_id,kind,lower(regexp_replace(btrim(external_ref),'[[:space:]]+','','g'))) where status<>'excluded';
create index salary_product_sale_entries_sale_date_idx on public.salary_product_sale_entries(sale_id,entry_date);
alter table public.salary_product_sales enable row level security;
alter table public.salary_product_sale_entries enable row level security;
revoke all on public.salary_product_sales,public.salary_product_sale_entries from public,anon,authenticated;
grant select on public.salary_product_sales,public.salary_product_sale_entries to authenticated;
grant insert(client_id,client_name,seller_id,product_type,deal_ref,connected_on) on public.salary_product_sales to authenticated;
grant insert(sale_id,kind,entry_date,due_date,amount,external_ref,status,comment) on public.salary_product_sale_entries to authenticated;
grant update(status) on public.salary_product_sale_entries to authenticated;
create policy standalone_sales_read on public.salary_product_sales for select to authenticated using ((select public.is_manager()) or ((select public.is_active_user()) and seller_id=(select auth.uid())));
create policy standalone_sales_insert on public.salary_product_sales for insert to authenticated with check ((select public.is_manager()) and created_by=(select auth.uid()));
create policy standalone_entries_read on public.salary_product_sale_entries for select to authenticated using ((select public.is_manager()) or exists(select 1 from public.salary_product_sales s where s.id=sale_id and s.seller_id=(select auth.uid()) and (select public.is_active_user())));
create policy standalone_entries_insert on public.salary_product_sale_entries for insert to authenticated with check ((select public.is_manager()) and created_by=(select auth.uid()) and status in ('confirmed','paid'));
create policy standalone_entries_update on public.salary_product_sale_entries for update to authenticated using ((select public.is_manager()) and status<>'excluded') with check ((select public.is_manager()) and status in ('confirmed','paid','excluded'));
-- Use the pre-existing salary audit trigger without altering it.
create trigger standalone_sales_audit after insert on public.salary_product_sales for each row execute function public.salary_audit_trigger();
create trigger standalone_entries_audit after insert or update on public.salary_product_sale_entries for each row execute function public.salary_audit_trigger();

create function campbox_internal.guard_standalone_sale() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.profiles p where p.id=new.seller_id and p.active and p.role in ('employee','manager')) then raise exception 'Выберите действующего сотрудника продаж'; end if;
 if new.connected_on>(now() at time zone 'Europe/Moscow')::date then raise exception 'Дата фактической продажи не может быть будущей'; end if;
 if new.client_id is not null then
   select client_name into new.client_name from public.salary_clients where id=new.client_id;
   if new.client_name is null then raise exception 'Клиент не найден'; end if;
 end if;
 return new;
end $$;
create trigger standalone_sale_guard before insert on public.salary_product_sales for each row execute function campbox_internal.guard_standalone_sale();

create function campbox_internal.guard_standalone_entry() returns trigger language plpgsql security invoker set search_path='' as $$
declare sale_date date;
begin
 select connected_on into sale_date from public.salary_product_sales where id=new.sale_id;
 if sale_date is null or new.entry_date<sale_date then raise exception 'Дата записи не может предшествовать дате продажи'; end if;
 if new.entry_date>(now() at time zone 'Europe/Moscow')::date then raise exception 'Нельзя фиксировать будущую фактическую запись'; end if;
 if tg_op='UPDATE' and old.status='excluded' then raise exception 'Исключённая запись неизменяема'; end if;
 if exists(select 1 from public.sales_v4_closed_months c where c.month=date_trunc('month',new.entry_date::timestamp)::date) then raise exception 'Период закрыт: необходима бухгалтерская сверка'; end if;
 return new;
end $$;
create trigger standalone_entry_guard before insert or update on public.salary_product_sale_entries for each row execute function campbox_internal.guard_standalone_entry();
revoke all on function campbox_internal.guard_standalone_sale(),campbox_internal.guard_standalone_entry() from public,anon,authenticated;
CREATE OR REPLACE FUNCTION sales_v4_private.sales_marketing_snapshot(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_start date; v_end date; v_today date := (now() at time zone 'Europe/Moscow')::date; v_cut date;
begin
 if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and p.role='marketer') then
   raise exception 'Marketing read access required' using errcode='42501';
 end if;
 if p_month is null or p_month<>date_trunc('month',p_month)::date or p_month>date_trunc('month',v_today)::date then
   raise exception 'Invalid report month' using errcode='22023';
 end if;
 v_start:=p_month;v_end:=(p_month+interval '1 month')::date;v_cut:=least(v_end-1,v_today);
 return jsonb_build_object(
 'month',v_start,'cutoff',v_cut,
 'clients',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,client_name,active,contract_number from public.salary_clients) x),'[]'::jsonb),
 'contracts',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,client_id,contractor_id,contract_number,signed_date,credited_date,status from public.salary_contracts) x),'[]'::jsonb),
 'products',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,client_id,contract_id,product_type,active from public.salary_client_products) x),'[]'::jsonb),
 'crm',coalesce((select jsonb_agg(to_jsonb(x)) from (select client_id,bitrix_campbox,bitrix_travelline from public.sales_v4_client_crm) x),'[]'::jsonb),
 'overrides',coalesce((select jsonb_agg(to_jsonb(x)) from (select client_id,product_type,status,connected_on,provider_name from public.sales_v4_product_status) x),'[]'::jsonb),
 'members',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,full_name from public.profiles where role in ('manager','employee')) x),'[]'::jsonb),
 'plans',coalesce((select jsonb_agg(to_jsonb(x)) from (select year,month_no,value from public.sales_v4_management_plans) x),'[]'::jsonb),
 'months',coalesce((select jsonb_agg(to_jsonb(x)) from (select month,target_plan from public.month_settings) x),'[]'::jsonb),
 'daily',coalesce((select jsonb_agg(to_jsonb(x)) from (select report_date,user_id,calls_plan,calls_fact,booked_plan,booked_fact,meetings_plan,meetings_fact,offers_plan,offers_fact,follow_plan,follow_fact,connected_plan,connected_fact,requisites_fact from public.daily_sales where report_date>=v_start and report_date<=v_cut) x),'[]'::jsonb),
 'summaries',coalesce((select jsonb_agg(to_jsonb(x)) from (select report_date,day_summary,result_text,blockers_text,tomorrow_text from public.day_settings where report_date>=v_start and report_date<=v_cut) x),'[]'::jsonb),
 'checkpoints',coalesce((select jsonb_agg(to_jsonb(x)) from (select checkpoint_date,plan,fact,comment from public.checkpoints where month=v_start) x),'[]'::jsonb),
 'charges',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,contract_id,month,amount,due_date,product_type from public.sales_finance_charges where month<=v_cut) x),'[]'::jsonb),
 'payments',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,client_id,contract_id,payment_date,product_type,event_type,status,amount from public.salary_payments where event_type='payment' and status in ('paid','confirmed') and payment_date<=v_cut) x),'[]'::jsonb),
 'standaloneSales',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,client_id,client_name,product_type,deal_ref,connected_on from public.salary_product_sales where connected_on<=v_cut) x),'[]'::jsonb),
 'standaloneEntries',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,sale_id,kind,entry_date,due_date,amount,status from public.salary_product_sale_entries where status in ('paid','confirmed') and entry_date<=v_cut) x),'[]'::jsonb),
 'openingBalances',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,contract_id,product_type,as_of,amount,due_date from public.sales_v4_opening_balances where as_of<=v_cut) x),'[]'::jsonb)
 );
end;$function$;
commit;
