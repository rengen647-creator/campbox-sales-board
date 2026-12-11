-- Month-end reconciled debt balances. No mutation to charge, receipt or payroll records.
set local lock_timeout='5s';
create table public.sales_v4_opening_balances (
 id uuid primary key default gen_random_uuid(),
 contract_id uuid not null references public.salary_contracts(id) on delete restrict,
 product_type text not null check(product_type in ('campbox','site','comfort_booking','order_management','maps','acquiring','site_support')),
 as_of date not null check(as_of=(date_trunc('month',as_of)::date+interval '1 month'-interval '1 day')::date and as_of>=date '2020-01-01'),
 amount numeric(14,2) not null check(amount>=0),
 due_date date,
 note text not null check(length(btrim(note)) between 1 and 500),
 created_by uuid references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(contract_id,product_type,as_of)
);
alter table public.sales_v4_opening_balances enable row level security;
revoke all on public.sales_v4_opening_balances from public,anon,authenticated;
grant select on public.sales_v4_opening_balances to authenticated;
create policy opening_balances_manager_read on public.sales_v4_opening_balances for select to authenticated using ((select public.is_manager()));
create or replace function sales_v4_private.import_opening_balances(p_rows jsonb,p_commit boolean default false,p_version text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare x jsonb; out_rows jsonb:='[]'; accepted jsonb:='[]'; d jsonb; ct public.salary_contracts%rowtype; cl public.salary_clients%rowtype; prior public.sales_v4_opening_balances%rowtype; saved public.sales_v4_opening_balances%rowtype; k uuid; cid uuid; typ text; dt date; due date; cents bigint; note text; row_no integer; ver text; n integer:=0; total bigint:=0; has_prior boolean; covered_charges numeric; covered_payments numeric;
begin
 if auth.uid() is null or not coalesce(public.is_manager(),false) then raise exception 'Forbidden' using errcode='42501';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 2000 then raise exception 'Загрузите от 1 до 2000 заполненных строк';end if;
 if p_commit is true then
  perform pg_advisory_xact_lock(hashtext('sales_v4_opening_balances'));
  lock table public.sales_v4_opening_balances in share row exclusive mode;
  lock table public.salary_contracts,public.salary_clients,public.sales_finance_charges,public.salary_payments in share mode;
 end if;
 for x in select value from jsonb_array_elements(p_rows) loop
  row_no:=jsonb_array_length(out_rows)+1;
  begin
   if jsonb_typeof(x) is distinct from 'object' then raise exception 'Неверная строка';end if;
   if jsonb_typeof(x->'row')='number' then row_no:=(x->>'row')::integer;end if;
   k:=(x->>'contract_id')::uuid;cid:=(x->>'client_id')::uuid;typ:=x->>'product_type';
   if k is null or cid is null or typ is null or typ not in ('campbox','site','comfort_booking','order_management','maps','acquiring','site_support') then raise exception 'Неизвестный договор или продукт';end if;
   select * into ct from public.salary_contracts where id=k and client_id=cid;
   if not found then raise exception 'Договор не найден';end if;
   select * into strict cl from public.salary_clients where id=cid;
   if x->>'client_name' is distinct from cl.client_name or coalesce(x->>'contract_number','') is distinct from coalesce(ct.contract_number,'') then raise exception 'Карточка изменилась: скачайте новый шаблон';end if;
   if coalesce(x->>'as_of','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Укажите дату сверки';end if;
   dt:=(x->>'as_of')::date;
   if dt<date '2020-01-01' or dt>=(now() at time zone 'Europe/Moscow')::date or dt<>(date_trunc('month',dt)::date+interval '1 month'-interval '1 day')::date or (ct.signed_date is not null and dt<ct.signed_date) then raise exception 'Дата сверки — последний день прошедшего месяца, не раньше подписания';end if;
   due:=null;if nullif(x->>'due_date','') is not null then due:=(x->>'due_date')::date;end if;
   if jsonb_typeof(x->'cents') is distinct from 'number' or (x->>'cents')::numeric not between 0 and 99999999999999 or trunc((x->>'cents')::numeric)<>(x->>'cents')::numeric then raise exception 'Остаток должен быть неотрицательным числом с точностью до копейки';end if;
   cents:=(x->>'cents')::bigint;note:=btrim(coalesce(x->>'note',''));
   if length(note) not between 1 and 500 then raise exception 'Укажите основание сверки / комментарий (до 500 символов)';end if;
   if exists(select 1 from jsonb_array_elements(accepted) a where a->>'contract_id'=k::text and a->>'product_type'=typ) then raise exception 'Дубль договора и продукта в файле';end if;
   select * into prior from public.sales_v4_opening_balances where contract_id=k and product_type=typ and as_of=dt;
   has_prior:=found;
   if has_prior and prior.amount=cents::numeric/100 and prior.due_date is not distinct from due and prior.note=note then raise exception 'Такой остаток уже сохранён';end if;
   select coalesce(sum(amount),0) into covered_charges from public.sales_finance_charges where contract_id=k and product_type=typ and month<=dt;
   select coalesce(sum(amount),0) into covered_payments from public.salary_payments where contract_id=k and client_id=cid and product_type=typ and payment_date<=dt and event_type='payment' and status in ('paid','confirmed');
   d:=jsonb_build_object('row',row_no,'contract_id',k,'client_id',cid,'client_name',cl.client_name,'contract_number',coalesce(ct.contract_number,''),'product_type',typ,'as_of',dt,'due_date',due,'cents',cents,'note',note,'old_cents',case when has_prior then round(prior.amount*100)::bigint else null end,'prior',case when has_prior then to_jsonb(prior) else null end,'covered_charges',covered_charges,'covered_payments',covered_payments,'status','ready');
   accepted:=accepted||jsonb_build_array(d);out_rows:=out_rows||jsonb_build_array(d);total:=total+cents;
  exception when others then
   out_rows:=out_rows||jsonb_build_array(jsonb_build_object('row',row_no,'client_name',left(coalesce(x->>'client_name',''),150),'product_type',left(coalesce(x->>'product_type',''),40),'status','blocked','reason',left(sqlerrm,250)));
  end;
 end loop;
 ver:=md5(out_rows::text);
 if p_commit is true then
  if p_version is distinct from ver then raise exception 'Данные изменились. Проверьте файл заново';end if;
  for d in select value from jsonb_array_elements(accepted) loop
   k:=(d->>'contract_id')::uuid;typ:=d->>'product_type';dt:=(d->>'as_of')::date;
   select * into prior from public.sales_v4_opening_balances where contract_id=k and product_type=typ and as_of=dt;
   has_prior:=found;
   insert into public.sales_v4_opening_balances(contract_id,product_type,as_of,amount,due_date,note,created_by)
   values(k,typ,dt,(d->>'cents')::numeric/100,(d->>'due_date')::date,d->>'note',auth.uid())
   on conflict(contract_id,product_type,as_of) do update set amount=excluded.amount,due_date=excluded.due_date,note=excluded.note,updated_at=now() returning * into saved;
   insert into public.sales_v4_audit(entity,action,old_data,new_data,actor_id) values('opening_balances',case when has_prior then 'UPDATE' else 'INSERT' end,case when has_prior then to_jsonb(prior) else null end,to_jsonb(saved),auth.uid());
   n:=n+1;
  end loop;
 end if;
 return jsonb_build_object('rows',out_rows,'version',ver,'ready',jsonb_array_length(accepted),'blocked',jsonb_array_length(out_rows)-jsonb_array_length(accepted),'total_cents',total,'saved',n);
end $$;
revoke all on function sales_v4_private.import_opening_balances(jsonb,boolean,text) from public,anon,authenticated;
grant execute on function sales_v4_private.import_opening_balances(jsonb,boolean,text) to authenticated;
create or replace function public.sales_v4_import_opening_balances(p_rows jsonb,p_commit boolean default false,p_version text default null)
returns jsonb language sql security invoker set search_path='' as $$ select sales_v4_private.import_opening_balances(p_rows,p_commit,p_version) $$;
revoke all on function public.sales_v4_import_opening_balances(jsonb,boolean,text) from public,anon,authenticated;
grant execute on function public.sales_v4_import_opening_balances(jsonb,boolean,text) to authenticated;

CREATE OR REPLACE FUNCTION sales_v4_private.ai_management_summary(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_uid uuid:=auth.uid();
 v_today date:=(now() AT TIME ZONE 'Europe/Moscow')::date;
 v_end date; v_cutoff date; v_year integer; v_month integer; v_year_start date;
 v_result jsonb;
BEGIN
 -- Use a dedicated Auth account without an active Sales or CSM role.
 IF v_uid IS NULL OR NOT EXISTS (
   SELECT 1 FROM sales_v4_private.ai_reader_grants g WHERE g.user_id=v_uid AND g.enabled AND g.expires_at>now()
 ) OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=v_uid AND NOT p.active)
 OR EXISTS(SELECT 1 FROM public.csm_memberships c WHERE c.user_id=v_uid AND c.active AND NOT c.archived)
 THEN RAISE EXCEPTION 'Read-only analytics access required' USING errcode='42501'; END IF;
 IF p_month IS NULL OR p_month<>date_trunc('month',p_month)::date OR p_month<date '2020-01-01' OR p_month>date_trunc('month',v_today)::date
 THEN RAISE EXCEPTION 'Invalid reporting month' USING errcode='22023'; END IF;
 v_end:=(p_month+interval '1 month')::date;
 v_cutoff:=least(v_today,v_end-1);
 v_year:=extract(year from p_month); v_month:=extract(month from p_month); v_year_start:=make_date(v_year,1,1);
 WITH ch AS (
   SELECT f.id,f.contract_id,c.client_id,f.product_type,f.month,f.due_date,f.amount
   FROM public.sales_finance_charges f JOIN public.salary_contracts c ON c.id=f.contract_id
   JOIN public.salary_clients cl ON cl.id=c.client_id WHERE f.month<=v_cutoff
 ), pay AS (
   SELECT p.contract_id,p.client_id,p.product_type,p.payment_date,p.amount
   FROM public.salary_payments p JOIN public.salary_contracts c ON c.id=p.contract_id AND c.client_id=p.client_id
   JOIN public.salary_clients cl ON cl.id=c.client_id
   WHERE p.payment_date<=v_cutoff AND p.event_type='payment' AND p.status IN ('confirmed','paid')
 ), op AS (
   SELECT DISTINCT ON (o.contract_id,o.product_type) o.id,o.contract_id,c.client_id,o.product_type,o.as_of,o.due_date,o.amount
   FROM public.sales_v4_opening_balances o JOIN public.salary_contracts c ON c.id=o.contract_id
   JOIN public.salary_clients cl ON cl.id=c.client_id WHERE o.as_of<=v_cutoff
   ORDER BY o.contract_id,o.product_type,o.as_of DESC
 ), alloc_ch AS (
   SELECT ch.*,false AS is_opening FROM ch LEFT JOIN op USING(contract_id,product_type)
   WHERE op.id IS NULL OR ch.month>op.as_of
   UNION ALL SELECT id,contract_id,client_id,product_type,as_of,due_date,amount,true FROM op
 ), firsts AS (
   SELECT a.contract_id,a.product_type,min(a.month) AS first_month,max(op.as_of) AS balance_date
   FROM alloc_ch a LEFT JOIN op USING(contract_id,product_type) GROUP BY 1,2
 ), available AS (
   SELECT f.contract_id,f.product_type,coalesce(sum(p.amount),0) AS paid FROM firsts f
   LEFT JOIN pay p ON p.contract_id=f.contract_id AND p.product_type=f.product_type
   AND (CASE WHEN f.balance_date IS NOT NULL THEN p.payment_date>f.balance_date ELSE p.payment_date>=f.first_month END) GROUP BY 1,2
 ), ranked AS (
   SELECT alloc_ch.*,coalesce(sum(amount) OVER(PARTITION BY contract_id,product_type ORDER BY is_opening DESC,coalesce(due_date,month),id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS previous
   FROM alloc_ch
 ), balances AS (
   SELECT r.*,greatest(r.amount-greatest(a.paid-r.previous,0),0) AS remaining
   FROM ranked r JOIN available a USING(contract_id,product_type)
 ), by_product AS (
   SELECT p.product_type,sum(p.amount) AS amount,count(*) AS entries FROM pay p WHERE p.payment_date>=p_month GROUP BY 1
 )
 SELECT jsonb_build_object(
   'schema_version',1,'currency','RUB','period',to_char(p_month,'YYYY-MM'),'as_of',v_cutoff,'generated_at',now(),
   'sales',jsonb_build_object(
      'annual_plan',(SELECT value FROM public.sales_v4_management_plans WHERE year=v_year AND month_no=0),
      'year_to_date_fact',(SELECT count(*) FROM public.salary_contracts WHERE status<>'terminated' AND coalesce(credited_date,signed_date) BETWEEN v_year_start AND v_cutoff),
      'month_plan',(SELECT target_plan FROM public.month_settings WHERE month=p_month),
      'month_goal',(SELECT value FROM public.sales_v4_management_plans WHERE year=v_year AND month_no=v_month),
      'month_fact',(SELECT count(*) FROM public.salary_contracts WHERE status<>'terminated' AND coalesce(credited_date,signed_date) BETWEEN p_month AND v_cutoff)
   ),
   'activities',(SELECT jsonb_build_object('calls',coalesce(sum(calls_fact),0),'booked',coalesce(sum(booked_fact),0),'meetings',coalesce(sum(meetings_fact),0),'offers',coalesce(sum(offers_fact),0),'followups',coalesce(sum(follow_fact),0)) FROM public.daily_sales WHERE report_date BETWEEN p_month AND v_cutoff),
   'finance',jsonb_build_object(
      'received_month',(SELECT coalesce(sum(amount),0) FROM pay WHERE payment_date>=p_month),
      'received_total_to_cutoff',(SELECT coalesce(sum(amount),0) FROM pay),
      'charged_month',(SELECT coalesce(sum(amount),0) FROM ch WHERE month>=p_month),
      'charged_total_to_cutoff',(SELECT coalesce(sum(amount),0) FROM ch),
      'estimated_debt',(SELECT coalesce(sum(remaining),0) FROM balances),
      'estimated_overdue',(SELECT coalesce(sum(remaining),0) FROM balances WHERE due_date<v_cutoff),
      'debtor_count',(SELECT count(DISTINCT client_id) FROM balances WHERE remaining>0),
      'overdue_count',(SELECT count(DISTINCT client_id) FROM balances WHERE remaining>0 AND due_date<v_cutoff),
      'receipt_products',coalesce((SELECT jsonb_object_agg(product_type,jsonb_build_object('amount',amount,'entries',entries)) FROM by_product),'{}'::jsonb)
   ),
   'current_client_counts',jsonb_build_object(
      'all',(SELECT count(*) FROM public.salary_clients),
      'active',(SELECT count(*) FROM public.salary_clients WHERE active),
      'active_contracts',(SELECT count(*) FROM public.salary_contracts c JOIN public.salary_clients cl ON cl.id=c.client_id WHERE c.status='active' AND cl.active)
   ),
   'limitations',jsonb_build_array(
      'Debt uses the latest reconciled month-end opening balance when available, then subsequent charges and receipts FIFO by contract and product. Opening balances are not revenue.',
      'Historical sales reflect the current contract register, not an immutable sales event history.',
      'Current client counts reflect today, not the selected historical month.',
      'No individual salaries, contact details, free text, client names, account identifiers or credentials are returned.'
   )
 ) INTO v_result;
 RETURN v_result;
END $$;
