-- Include active CampBox camps without an active contract; import document numbers explicitly.
set local lock_timeout='5s';
create or replace function sales_v4_private.product_report(p_month date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare doc jsonb; m text; locked boolean;
begin
 if auth.uid() is null or not coalesce(public.is_manager(),false) then raise exception 'Forbidden' using errcode='42501';end if;
 if p_month is null or extract(day from p_month)<>1 or p_month>date_trunc('month',now() at time zone 'Europe/Moscow')::date then raise exception 'Invalid report month';end if;
 m:=to_char(p_month,'YYYY-MM');
 locked:=exists(select 1 from public.sales_v4_closed_months where month=p_month);
 with candidates as (
 select c.id contract_id,c.client_id,c.contract_number,cl.client_name,c.signed_date,
 t.type,t.minimum_cents,t.vat_bps,t.billing_start,t.suspended,
 (select count(*) from public.salary_contracts cc where cc.client_id=c.client_id and cc.status='active') as cycles,
 exists(select 1 from public.salary_contract_pauses pp where pp.contract_id=c.id and pp.pause_start<(p_month+interval '1 month')::date and (pp.resumed_at is null or pp.resumed_at>p_month)) as paused,
 coalesce((select s.status from public.sales_v4_product_status s where s.client_id=c.client_id and s.product_type='campbox'),
 case when exists(select 1 from public.salary_client_products p join public.salary_contracts k on k.id=p.contract_id where p.client_id=c.client_id and k.client_id=c.client_id and k.status='active' and p.product_type='campbox' and p.active) then 'connected' else 'unknown' end) as campbox_status,
 coalesce((select jsonb_object_agg(f.product_type,jsonb_build_object('cents',round(f.amount*100)::bigint,'id',f.id,'due_date',f.due_date,'updated_at',f.updated_at,'note',f.note)) from public.sales_finance_charges f where f.contract_id=c.id and f.month=p_month),'{}'::jsonb) as existing
 from public.salary_contracts c join public.salary_clients cl on cl.id=c.client_id
 left join lateral (select * from public.sales_v4_billing_terms b where b.contract_id=c.id and b.effective_month<=p_month order by b.effective_month desc limit 1) t on true
 where c.status='active' and cl.active
 ), report as (
 select *,case when cycles>1 then 'Несколько активных договоров: распределите суммы вручную'
 when signed_date is null or signed_date>p_month then 'Дата подписания / неполный месяц: ручная сверка'
 when type is null then 'Тариф не заполнен: внесите сумму вручную'
 when suspended or paused then 'Пауза: ручная сверка'
 when billing_start>p_month then 'Дата начала / неполный месяц: ручная сверка'
 when type='percent_only' then 'Только процент: внесите фактическую комиссию'
 else 'Минимум / фиксированный платёж с НДС — предварительная сумма' end as hint,
 case when cycles=1 and signed_date<=p_month and billing_start<=p_month and not suspended and not paused and type in ('fixed','percent_min') then minimum_cents+round(minimum_cents::numeric*vat_bps/10000)::bigint else null end as suggested
 from candidates where campbox_status='connected'
 )
 select jsonb_build_object('month',m,'closed',locked,'rows',coalesce(jsonb_agg(jsonb_build_object('contract_id',contract_id,'client_id',client_id,'client_name',client_name,'contract_number',coalesce(contract_number,''),'existing',existing,'suggested_campbox_cents',suggested,'hint',hint) order by client_name,contract_id),'[]'::jsonb)) into doc from report;
 -- Synthetic identity is only a workbook row key, never a contract UUID.
 doc:=jsonb_set(doc,'{rows}',(
   select coalesce(jsonb_agg(row_doc order by row_doc->>'client_name',row_doc->>'contract_id'),'[]'::jsonb)
   from (
     select value as row_doc from jsonb_array_elements(doc->'rows')
     union all
     select jsonb_build_object('contract_id','missing:'||cl.id::text,'client_id',cl.id,'client_name',cl.client_name,
       'contract_number',coalesce(cl.contract_number,''),'existing','{}'::jsonb,'suggested_campbox_cents',null,
       'missing_contract',true,'hint','Нет активного договора в финансах. Суммы заблокированы; номер можно сохранить в карточке.'||
       coalesce((select ' Номер в КСМ: '||string_agg(distinct nullif(btrim(c.contract_number),''),', ') from public.csm_camps c where c.sales_client_id=cl.id),''))
     from public.salary_clients cl
     join public.sales_v4_product_status s on s.client_id=cl.id and s.product_type='campbox' and s.status='connected'
     where cl.active and not exists(select 1 from public.salary_contracts c where c.client_id=cl.id and c.status='active')
   ) rows
 ));
 return doc||jsonb_build_object('version',md5(doc::text));
end $$;
revoke all on function sales_v4_private.product_report(date) from public,anon,authenticated;
grant execute on function sales_v4_private.product_report(date) to authenticated;
create or replace function public.sales_v4_product_report(p_month date) returns jsonb
language sql security invoker set search_path='' as $$ select sales_v4_private.product_report(p_month) $$;
revoke all on function public.sales_v4_product_report(date) from public,anon,authenticated;
grant execute on function public.sales_v4_product_report(date) to authenticated;
create or replace function sales_v4_private.apply_product_report(p_month date,p_version text,p_changes jsonb,p_due_date date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare doc jsonb; x jsonb; r jsonb; k uuid; product text; cents bigint; prior public.sales_finance_charges%rowtype; saved public.sales_finance_charges%rowtype; n integer:=0; numbers integer:=0; new_num text; old_num text; cl public.salary_clients%rowtype; ct public.salary_contracts%rowtype;
begin
 if auth.uid() is null or not coalesce(public.is_manager(),false) then raise exception 'Forbidden' using errcode='42501';end if;
 if p_month is null or p_version is null or jsonb_typeof(p_changes) is distinct from 'array' then raise exception 'Invalid import input';end if;
 if jsonb_array_length(p_changes) not between 1 and 10000 then raise exception 'Invalid change count';end if;
 perform pg_advisory_xact_lock(hashtext('sales_v4_register:'||to_char(p_month,'YYYY-MM')));
 doc:=sales_v4_private.product_report(p_month);
 if (doc->>'closed')::boolean then raise exception 'Month already closed';end if;
 if doc->>'version' is distinct from p_version then raise exception 'Реестр изменился. Скачайте свежий Excel';end if;
 if exists(select 1 from jsonb_array_elements(p_changes) v where jsonb_typeof(v) is distinct from 'object' or jsonb_typeof(v->'contract_id') is distinct from 'string' or jsonb_typeof(v->'product_type') is distinct from 'string' or (v->>'product_type'<>'contract_number' and jsonb_typeof(v->'new_cents') is distinct from 'number')) then raise exception 'Invalid correction fields';end if;
 if (select count(distinct (v->>'contract_id',v->>'product_type')) from jsonb_array_elements(p_changes) v)<>jsonb_array_length(p_changes) then raise exception 'Duplicate product cells';end if;
 for x in select value from jsonb_array_elements(p_changes) loop
  select value into r from jsonb_array_elements(doc->'rows') where value->>'contract_id'=x->>'contract_id' and value->>'client_id'=x->>'client_id';
  if r is null then raise exception 'Unknown camp/contract';end if;
  product:=x->>'product_type';
  if product='contract_number' then
   if jsonb_typeof(x->'new_number') is distinct from 'string' then raise exception 'Номер договора должен быть текстом';end if;
   new_num:=btrim(x->>'new_number');
   if new_num='' or length(new_num)>120 or new_num ~ '[[:cntrl:]]' then raise exception 'Неверный номер договора';end if;
   old_num:=coalesce(r->>'contract_number','');
   if new_num=old_num then continue;end if;
   select * into cl from public.salary_clients where id=(r->>'client_id')::uuid and active for update;
   if not found then raise exception 'Карточка клиента изменилась';end if;
   if coalesce((r->>'missing_contract')::boolean,false) then
    if exists(select 1 from public.salary_contracts where client_id=cl.id and status='active') or coalesce(cl.contract_number,'')<>old_num then raise exception 'Договор изменился. Скачайте свежий Excel';end if;
    update public.salary_clients set contract_number=new_num,updated_at=now() where id=cl.id;
   else
    select * into ct from public.salary_contracts where id=(r->>'contract_id')::uuid and client_id=cl.id and status='active' for update;
    if not found or coalesce(ct.contract_number,'')<>old_num then raise exception 'Договор изменился. Скачайте свежий Excel';end if;
    update public.salary_contracts set contract_number=new_num,updated_at=now() where id=ct.id;
    -- The client-level mirror is only unambiguous for a single active contract.
    if (select count(*) from public.salary_contracts where client_id=cl.id and status='active')=1
       and (nullif(btrim(cl.contract_number),'') is null or cl.contract_number=old_num) then
     update public.salary_clients set contract_number=new_num,updated_at=now() where id=cl.id;
    end if;
   end if;
   insert into public.sales_v4_audit(entity,action,old_data,new_data,actor_id)
   values('contract_number_excel','UPDATE',jsonb_build_object('client_id',cl.id,'contract_id',r->>'contract_id','contract_number',old_num),jsonb_build_object('client_id',cl.id,'contract_id',r->>'contract_id','contract_number',new_num),auth.uid());
   numbers:=numbers+1;continue;
  end if;
  if coalesce((r->>'missing_contract')::boolean,false) then raise exception 'Нет активного договора: %. Суммы не сохранены',r->>'client_name';end if;
  if p_due_date is null or p_due_date<p_month then raise exception 'Укажите срок оплаты';end if;
  if product not in ('campbox','site','comfort_booking','order_management','maps','acquiring','site_support') then raise exception 'Invalid product';end if;
  if (x->>'new_cents')::numeric not between 0 and 99999999999999 or trunc((x->>'new_cents')::numeric)<>(x->>'new_cents')::numeric then raise exception 'Invalid amount';end if;
  k:=(x->>'contract_id')::uuid;cents:=(x->>'new_cents')::bigint;
  select * into prior from public.sales_finance_charges f where f.contract_id=k and f.month=p_month and f.product_type=product for update;
  if found then
   if round(prior.amount*100)::bigint=cents then continue;end if;
   update public.sales_finance_charges set amount=cents::numeric/100,due_date=coalesce(prior.due_date,p_due_date),note=prior.note||case when prior.note='' then '' else ' / ' end||'Корректировка Excel',updated_at=now() where id=prior.id returning * into saved;
   insert into public.sales_v4_audit(entity,action,old_data,new_data,actor_id) values('product_report','UPDATE',to_jsonb(prior),to_jsonb(saved),auth.uid());
  else
   if cents=0 then continue;end if;
   insert into public.sales_finance_charges(contract_id,month,product_type,amount,due_date,note,created_by) values(k,p_month,product,cents::numeric/100,p_due_date,'Реестр выставленных сумм Excel',auth.uid()) returning * into saved;
   insert into public.sales_v4_audit(entity,action,old_data,new_data,actor_id) values('product_report','INSERT',null,to_jsonb(saved),auth.uid());
  end if;
  n:=n+1;
 end loop;
 return jsonb_build_object('count',n,'number_count',numbers,'report',sales_v4_private.product_report(p_month));
end $$;
revoke all on function sales_v4_private.apply_product_report(date,text,jsonb,date) from public,anon,authenticated;
grant execute on function sales_v4_private.apply_product_report(date,text,jsonb,date) to authenticated;
create or replace function public.sales_v4_apply_product_report(p_month date,p_version text,p_changes jsonb,p_due_date date) returns jsonb
language sql security invoker set search_path='' as $$ select sales_v4_private.apply_product_report(p_month,p_version,p_changes,p_due_date) $$;
revoke all on function public.sales_v4_apply_product_report(date,text,jsonb,date) from public,anon,authenticated;
grant execute on function public.sales_v4_apply_product_report(date,text,jsonb,date) to authenticated;
