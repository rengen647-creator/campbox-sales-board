-- Integration regression. Run only on an approved isolated/transactional environment.
-- Uses a manager test identity in the existing fixture, rolls back all rows.
begin;
do $test$
declare u uuid; tag text:=replace(gen_random_uuid()::text,'-',''); n text; a text; b text; k1 text; k2 text; doc jsonb; d date:='2099-12-09'; cid uuid; constraint_name text;
begin
 select id into u from public.profiles where role='manager' and active limit 1;
 if u is null then raise exception 'No active manager'; end if;
 if exists(select 1 from public.daily_sales where user_id=u and report_date=d) then raise exception 'Test date occupied'; end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 n:='QA-SHARED-'||tag; a:='QA Camp A '||tag; b:='QA Camp B '||tag; k1:='qa-a-'||tag; k2:='qa-b-'||tag;
 doc:=jsonb_build_object('__type','daily_reflection','contracts',jsonb_build_array(
 jsonb_build_object('id',k1,'client',a,'status','signed','signed_date','2026-12-08','contract_number',n),
 jsonb_build_object('id',k2,'client',b,'status','signed','signed_date','2026-12-08','contract_number',n)));
 insert into public.daily_sales(user_id,report_date,comment) values(u,d,doc::text);
 if (select count(*) from public.salary_contracts where contract_number=n)<>2 then raise exception 'Expected two salary contracts'; end if;
 if (select count(*) from public.csm_camps where contract_number=n)<>2 then raise exception 'Expected two CSM camps'; end if;
 update public.daily_sales set comment=doc::text where user_id=u and report_date=d;
 if (select count(*) from public.salary_contracts where contract_number=n)<>2 then raise exception 'Repeat save duplicated contracts'; end if;
 if (select count(*) from public.csm_camps where contract_number=n)<>2 then raise exception 'Repeat save duplicated CSM'; end if;
 begin
  update public.daily_sales set comment=jsonb_set(doc,'{contracts}',(doc->'contracts')||jsonb_build_array(jsonb_build_object('id','qa-duplicate-'||tag,'client',a,'status','signed','signed_date','2026-12-08','contract_number',lower(n))))::text where user_id=u and report_date=d;
  raise exception 'Duplicate camp was not blocked';
 exception when unique_violation then null; end;
 select client_id into cid from public.salary_contracts where sales_source_user_id=u and sales_source_contract_key=k1;
 begin
  insert into public.salary_contracts(client_id,contractor_id,signed_date,status,contract_number) values(cid,u,'2026-12-08','active',lower(n));
  raise exception 'Duplicate direct insert was not blocked';
 exception when unique_violation then get stacked diagnostics constraint_name=CONSTRAINT_NAME; if constraint_name<>'salary_contracts_client_number_unique' then raise; end if; end;
end $test$;
select 'PASS: shared number, separate CSM camps, repeat save idempotence, duplicate same camp rejected' as result;
rollback;
