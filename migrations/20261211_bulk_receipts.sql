-- Bulk receipt preview/commit. No new contracts, no accrual writes.
set local lock_timeout='5s';
create or replace function sales_v4_private.bulk_receipts(p_rows jsonb,p_commit boolean default false,p_version text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare x jsonb; out_rows jsonb:='[]'; accepted jsonb:='[]'; d jsonb; ct public.salary_contracts%rowtype; cl public.salary_clients%rowtype; pr public.salary_client_products%rowtype; saved public.salary_payments%rowtype; k uuid; cid uuid; typ text; dt date; cents bigint; num integer; ref text; note text; row_no integer; why text; ver text; n integer:=0; total bigint:=0; missing_product boolean; start_date date; existing_first date;
begin
 if auth.uid() is null or not coalesce(public.is_manager(),false) then raise exception 'Forbidden' using errcode='42501';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 2000 then raise exception 'Загрузите от 1 до 2000 заполненных строк';end if;
 if p_commit is true then
  perform pg_advisory_xact_lock(hashtext('sales_v4_bulk_receipts'));
  lock table public.salary_payments,public.salary_client_products in share row exclusive mode;
  lock table public.salary_contracts,public.salary_clients,public.sales_v4_product_status in share mode;
 end if;
 for x in select value from jsonb_array_elements(p_rows) loop
  row_no:=jsonb_array_length(out_rows)+1;
  begin
   if jsonb_typeof(x) is distinct from 'object' then raise exception 'Неверная строка';end if;
   if jsonb_typeof(x->'row')='number' then row_no:=(x->>'row')::integer;end if;
   k:=(x->>'contract_id')::uuid;cid:=(x->>'client_id')::uuid;typ:=x->>'product_type';
   if k is null or cid is null or typ is null or typ not in ('campbox','order_management','comfort_booking','maps','site','site_support') then raise exception 'Неизвестный договор или продукт';end if;
   select * into ct from public.salary_contracts where id=k and client_id=cid;
   if not found or ct.status not in ('active','paused') then raise exception 'Нет действующего договора; проверьте карточку';end if;
   select * into strict cl from public.salary_clients where id=cid;
   if x->>'client_name' is distinct from cl.client_name or coalesce(x->>'contract_number','') is distinct from coalesce(ct.contract_number,'') then raise exception 'Карточка изменилась: скачайте новый шаблон';end if;
   if coalesce(x->>'payment_date','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Укажите дату фактической оплаты';end if;
   dt:=(x->>'payment_date')::date;
   if dt<date '2020-01-01' or dt>(now() at time zone 'Europe/Moscow')::date then raise exception 'Дата оплаты вне допустимого диапазона';end if;
   if jsonb_typeof(x->'cents') is distinct from 'number' or (x->>'cents')::numeric not between 1 and 99999999999999 or trunc((x->>'cents')::numeric)<>(x->>'cents')::numeric then raise exception 'Сумма должна быть положительным числом с точностью до копейки';end if;
   cents:=(x->>'cents')::bigint;
   num:=null;if x->>'payment_number' is not null then
    if jsonb_typeof(x->'payment_number') is distinct from 'number' or (x->>'payment_number')::numeric not between 1 and 1000000 or trunc((x->>'payment_number')::numeric)<>(x->>'payment_number')::numeric then raise exception 'Неверный порядковый номер оплаты';end if;
    num:=(x->>'payment_number')::integer;
   end if;
   if typ in ('site','site_support') and num is null then raise exception 'Укажите номер оплаты: первый счёт = 1, последующие = 2 и далее';end if;
   ref:=nullif(btrim(coalesce(x->>'external_ref','')),'');note:=btrim(coalesce(x->>'comment',''));
   if length(ref)>160 or length(note)>500 or ref ~ '[[:cntrl:]]' then raise exception 'Слишком длинный идентификатор или комментарий';end if;
   select * into pr from public.salary_client_products where contract_id=k and product_type=typ;
   missing_product:=not found;
   if missing_product then
    if (select count(*) from public.salary_contracts where client_id=cid and status in ('active','paused'))<>1 or not exists(select 1 from public.sales_v4_product_status where client_id=cid and product_type=typ and status='connected') then raise exception 'Продукт не привязан к договору; проверьте направление';end if;
   elsif not pr.active or pr.client_id<>cid then raise exception 'Направление не активно';end if;
   if exists(select 1 from public.salary_payments p where p.contract_id=k and p.product_type=typ and p.event_type='payment' and p.status<>'excluded' and ((p.payment_date=dt and p.amount=cents::numeric/100 and (ref is null or nullif(btrim(p.external_ref),'') is null or p.external_ref=ref)) or (ref is not null and p.external_ref=ref))) then raise exception 'Дубль / похожая оплата уже есть в истории';end if;
   if exists(select 1 from jsonb_array_elements(accepted) a where a->>'contract_id'=k::text and a->>'product_type'=typ and (((a->>'payment_date')::date=dt and (a->>'cents')::bigint=cents and (ref is null or a->>'external_ref' is null or a->>'external_ref'=ref)) or (ref is not null and a->>'external_ref'=ref))) then raise exception 'Дубль в загруженном файле';end if;
   if typ in ('site','site_support') and num=1 and (exists(select 1 from public.salary_payments p where p.contract_id=k and p.product_type=typ and p.event_type='payment' and p.status<>'excluded' and coalesce(p.payment_number,1)=1) or exists(select 1 from jsonb_array_elements(accepted) a where a->>'contract_id'=k::text and a->>'product_type'=typ and (a->>'payment_number')::integer=1)) then raise exception 'Первый счёт уже учтён';end if;
   if typ='maps' and (exists(select 1 from public.salary_payments p where p.contract_id=k and p.product_type=typ and p.event_type='payment' and p.status<>'excluded') or exists(select 1 from jsonb_array_elements(accepted) a where a->>'contract_id'=k::text and a->>'product_type'=typ)) then raise exception 'Повторная оплата карт требует ручной сверки мотивации';end if;
   start_date:=case when missing_product then null else pr.first_payment_date end;
   if start_date is not null and dt<start_date then raise exception 'Оплата раньше даты первой оплаты: нужна сверка мотивации';end if;
   if start_date is null and exists(select 1 from public.salary_payments p where p.contract_id=k and p.product_type=typ and p.event_type='payment' and p.status<>'excluded') then raise exception 'Есть предыдущие оплаты без даты первой оплаты: нужна сверка мотивации';end if;
   d:=jsonb_build_object('row',row_no,'contract_id',k,'client_id',cid,'client_name',cl.client_name,'contract_number',coalesce(ct.contract_number,''),'product_type',typ,'payment_date',dt,'cents',cents,'payment_number',num,'external_ref',ref,'comment',note,'first_payment_date',start_date,'new_product',missing_product,'contractor_id',ct.contractor_id,'contract_status',ct.status,'status','ready');
   accepted:=accepted||jsonb_build_array(d);out_rows:=out_rows||jsonb_build_array(d);total:=total+cents;
  exception when others then
   why:=sqlerrm;out_rows:=out_rows||jsonb_build_array(jsonb_build_object('row',row_no,'client_name',left(coalesce(x->>'client_name',''),150),'product_type',left(coalesce(x->>'product_type',''),40),'status','blocked','reason',left(why,250)));
  end;
 end loop;
 ver:=md5(out_rows::text);
 if p_commit is true then
  if p_version is distinct from ver then raise exception 'Данные изменились. Проверьте файл заново';end if;
  -- Only explicitly previewed valid rows are recorded. Invalid rows are returned unchanged.
  for d in select value from jsonb_array_elements(accepted) order by value->>'payment_date', (value->>'row')::int loop
   k:=(d->>'contract_id')::uuid;cid:=(d->>'client_id')::uuid;typ:=d->>'product_type';dt:=(d->>'payment_date')::date;
   insert into public.salary_client_products(client_id,contract_id,product_type,first_payment_date,active,notes)
    values(cid,k,typ,dt,true,'Подключение подтверждено продуктовой матрицей; массовый учёт оплаты')
    on conflict(contract_id,product_type) do nothing;
   update public.salary_client_products set first_payment_date=dt,updated_at=now() where contract_id=k and product_type=typ and first_payment_date is null;
   insert into public.salary_payments(client_id,contract_id,product_type,payment_date,event_type,amount,payment_number,external_ref,status,comment,created_by)
    values(cid,k,typ,dt,'payment',(d->>'cents')::numeric/100,(d->>'payment_number')::int,d->>'external_ref','confirmed',d->>'comment',auth.uid()) returning * into saved;
   insert into public.sales_v4_audit(entity,action,old_data,new_data,actor_id) values('bulk_receipts','INSERT',null,to_jsonb(saved),auth.uid());
   n:=n+1;
  end loop;
 end if;
 return jsonb_build_object('rows',out_rows,'version',ver,'ready',jsonb_array_length(accepted),'blocked',jsonb_array_length(out_rows)-jsonb_array_length(accepted),'total_cents',total,'saved',n);
end $$;
revoke all on function sales_v4_private.bulk_receipts(jsonb,boolean,text) from public,anon,authenticated;
grant execute on function sales_v4_private.bulk_receipts(jsonb,boolean,text) to authenticated;
create or replace function public.sales_v4_bulk_receipts(p_rows jsonb,p_commit boolean default false,p_version text default null)
returns jsonb language sql security invoker set search_path='' as $$ select sales_v4_private.bulk_receipts(p_rows,p_commit,p_version) $$;
revoke all on function public.sales_v4_bulk_receipts(jsonb,boolean,text) from public,anon,authenticated;
grant execute on function public.sales_v4_bulk_receipts(jsonb,boolean,text) to authenticated;
