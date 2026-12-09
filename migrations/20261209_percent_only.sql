-- Existing tariffs and registers are not rewritten.
SET LOCAL lock_timeout='5s';
alter table public.sales_v4_billing_terms drop constraint sales_v4_billing_terms_type_check;
alter table public.sales_v4_billing_terms add constraint sales_v4_billing_terms_type_check check(type in ('fixed','percent_min','percent_only'));
alter table public.sales_v4_billing_terms add constraint sales_v4_percent_only_no_minimum check(type<>'percent_only' or minimum_cents=0);
create or replace function sales_v4_private.generate_register(p_month date,p_refresh boolean) returns jsonb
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
create or replace function sales_v4_private.apply_corrections(p_month date,p_version uuid,p_changes jsonb) returns jsonb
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
create or replace function sales_v4_private.approve_register(p_month date,p_version uuid,p_due_date date,p_ack boolean) returns jsonb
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
