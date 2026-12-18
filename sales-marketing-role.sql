begin;
alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check check(role in ('manager','employee','marketer'));
-- Preserve existing sales/manager semantics; marketer obtains only the projected read endpoint.
create or replace function public.is_active_user() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles p where p.id=auth.uid() and p.active=true and p.role in ('employee','manager'));
$$;
-- This existing direct handoff policy did not use is_active_user; exclude marketer explicitly.
create policy sales_handoff_no_marketer_insert on public.sales_training_handoff_events as restrictive for insert to authenticated with check (
 not exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='marketer')
);
create or replace function public.sales_marketing_snapshot(p_month date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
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
 'openingBalances',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,contract_id,product_type,as_of,amount,due_date from public.sales_v4_opening_balances where as_of<=v_cut) x),'[]'::jsonb)
 );
end;$$;
revoke all on function public.sales_marketing_snapshot(date) from public,anon;
grant execute on function public.sales_marketing_snapshot(date) to authenticated;
commit;