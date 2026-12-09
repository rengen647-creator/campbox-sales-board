-- Allow one document number across distinct camp/client records.
-- Existing UUIDs, handoff identity, finance and compensation are unchanged.
SET LOCAL lock_timeout='5s';
CREATE UNIQUE INDEX salary_contracts_client_number_unique ON public.salary_contracts
 (client_id, upper(regexp_replace(btrim(contract_number),'[[:space:]]+','','g')))
 WHERE contract_number IS NOT NULL AND btrim(contract_number)<>'';
DROP INDEX public.salary_contracts_contract_number_unique;
CREATE OR REPLACE FUNCTION campbox_internal.validate_signed_contract_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare doc jsonb; olddoc jsonb; item jsonb; prior jsonb; ky text; num text;
begin
 begin doc:=new.comment::jsonb; exception when others then return new; end;
 if doc->>'__type' is distinct from 'daily_reflection' or jsonb_typeof(doc->'contracts') is distinct from 'array' then return new; end if;
 begin olddoc:=old.comment::jsonb; exception when others then olddoc:='{}'::jsonb; end;
 for item in select value from jsonb_array_elements(doc->'contracts') loop
  if item->>'status' <> 'signed' then continue; end if;
  ky:=item->>'id'; num:=btrim(coalesce(item->>'contract_number',''));
  select value into prior from jsonb_array_elements(case when jsonb_typeof(olddoc->'contracts')='array' then olddoc->'contracts' else '[]'::jsonb end) where value->>'id'=ky limit 1;
  if num='' and coalesce(prior->>'status','')='signed' then continue; end if;
  if num='' then raise exception 'Номер договора обязателен при подписании' using errcode='23514'; end if;
  if length(num)>120 then raise exception 'Номер договора слишком длинный' using errcode='23514'; end if;
  if exists(
    select 1 from public.salary_contracts sc
    join public.salary_clients cl on cl.id=sc.client_id
    where upper(regexp_replace(btrim(sc.contract_number),'[[:space:]]+','','g'))=upper(regexp_replace(num,'[[:space:]]+','','g'))
      and (regexp_replace(lower(btrim(cl.client_name)),'[^[:alnum:]]','','g')=regexp_replace(lower(btrim(coalesce(item->>'client',''))),'[^[:alnum:]]','','g')
           or exists(select 1 from campbox_internal.sales_signed_handoffs h where h.sales_user_id=new.user_id and h.contract_key=ky and h.salary_client_id=sc.client_id))
      and (sc.sales_source_user_id is distinct from new.user_id or sc.sales_source_contract_key is distinct from ky)
   ) or exists(
    select 1 from jsonb_array_elements(doc->'contracts') other
    where other->>'status'='signed' and other->>'id' is distinct from ky
      and upper(regexp_replace(btrim(coalesce(other->>'contract_number','')),'[[:space:]]+','','g'))=upper(regexp_replace(num,'[[:space:]]+','','g'))
      and regexp_replace(lower(btrim(coalesce(other->>'client',''))),'[^[:alnum:]]','','g')=regexp_replace(lower(btrim(coalesce(item->>'client',''))),'[^[:alnum:]]','','g')
   ) then
   raise exception 'У этого лагеря уже есть договор с таким номером' using errcode='23505';
  end if;
 end loop;
 return new;
end $function$;
CREATE OR REPLACE FUNCTION public.campbox_quality_counts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select jsonb_build_object(
 'missing_contract_numbers',(select count(*) from public.salary_contracts where status='active' and nullif(btrim(contract_number),'') is null),
 'missing_csm_numbers',(select count(*) from public.csm_camps where active and nullif(btrim(contract_number),'') is null),
 'unassigned_csm',(select count(*) from public.csm_camps where active and responsible_id is null),
 'handoff_conflicts',(select count(*) from public.sales_handoff_statuses where state='conflict'),
 'handoff_without_salary',(select count(*) from public.sales_handoff_statuses h where h.state='linked' and not exists(
    select 1 from public.salary_contracts s where s.sales_source_user_id=h.sales_user_id and s.sales_source_contract_key=h.contract_key)),
 'salary_without_csm',(select count(*) from public.salary_contracts s where s.sales_source_contract_key is not null and not exists(
    select 1 from public.csm_camps c where c.sales_client_id=s.client_id)),
 'signed_date_disagreements',(select count(*) from public.salary_contracts s join public.salary_clients c on c.id=s.client_id
    where s.sales_source_contract_key is not null and c.signed_date is distinct from s.signed_date),
 'duplicate_client_name_groups',(select count(*) from (
    select regexp_replace(lower(btrim(client_name)),'[^[:alnum:]]','','g') norm from public.salary_clients
    group by 1 having count(*)>1) q),
 'duplicate_contract_number_groups',(select count(*) from (
    select client_id,upper(regexp_replace(btrim(contract_number),'[[:space:]]+','','g')) norm
    from public.salary_contracts where nullif(btrim(contract_number),'') is not null
    group by 1,2 having count(*)>1) q),
 'shared_contract_number_groups',(select count(*) from (
    select upper(regexp_replace(btrim(contract_number),'[[:space:]]+','','g')) norm
    from public.salary_contracts where nullif(btrim(contract_number),'') is not null
    group by 1 having count(distinct client_id)>1) q),
 'onboarding_tasks_missing',(select count(*) from public.salary_contracts s where s.sales_source_contract_key is not null
    and s.status <> 'terminated' and exists(select 1 from public.csm_camps c where c.sales_client_id=s.client_id)
    and not exists(select 1 from public.csm_onboarding_tasks t where t.salary_contract_id=s.id))
) where public.is_manager() or public.csm_is_manager()
$function$;
