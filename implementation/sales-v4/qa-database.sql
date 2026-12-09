\set ON_ERROR_STOP on
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$ begin
 begin perform public.sales_v4_generate_register('2020-02-01'); raise exception 'Employee unexpectedly generated register'; exception when insufficient_privilege then null; end;
 if (select count(*) from public.sales_v4_billing_terms)<>0 then raise exception 'Employee sees terms'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
insert into public.sales_v4_billing_terms(contract_id,effective_month,billing_start,type,minimum_cents,rate_bps,vat_bps)
values('20000000-0000-0000-0000-000000000001','2020-01-01','2020-01-01','percent_min',500000,100,2200);
do $$
declare a jsonb;b jsonb;c jsonb;v uuid;
begin
 a:=public.sales_v4_generate_register('2020-02-01');
 b:=public.sales_v4_generate_register('2020-02-01');
 if a<>b or (a->'rows'->0->>'total_cents')::bigint<>610000 then raise exception 'Draft/idempotency failed: %',a; end if;
 v:=(a->>'version')::uuid;
 b:=public.sales_v4_apply_corrections('2020-02-01',v,jsonb_build_array(jsonb_build_object('contract_id','20000000-0000-0000-0000-000000000001','client_id','10000000-0000-0000-0000-000000000001','old_base_cents',500000,'new_base_cents',700000,'reason','Test reconciliation')));
 if (b->'rows'->0->>'total_cents')::bigint<>854000 then raise exception 'VAT correction failed: %',b; end if;
 begin perform public.sales_v4_apply_corrections('2020-02-01',v,'[]'); raise exception 'Stale correction accepted'; exception when raise_exception then if sqlerrm='Stale correction accepted' then raise; end if; end;
 c:=public.sales_v4_approve_register('2020-02-01',(b->>'version')::uuid,'2020-03-15',true);
 if (c->>'total_cents')::bigint<>854000 then raise exception 'Approval amount failed'; end if;
 if (select amount from public.sales_finance_charges where month='2020-02-01')<>8540 then raise exception 'Ledger amount failed'; end if;
 if public.sales_v4_approve_register('2020-02-01',(b->>'version')::uuid,'2020-03-15',true)<>c then raise exception 'Retry failed'; end if;
 begin update public.sales_finance_charges set amount=1; raise exception 'Closed charge changed'; exception when raise_exception then if sqlerrm='Closed charge changed' then raise; end if; end;
 begin perform public.sales_v4_apply_corrections('2020-02-01',(b->>'version')::uuid,jsonb_build_array(jsonb_build_object('contract_id','20000000-0000-0000-0000-000000000001','client_id','10000000-0000-0000-0000-000000000001','old_base_cents',700000,'new_base_cents',800000,'reason','Late'))); raise exception 'Closed correction accepted'; exception when raise_exception then if sqlerrm='Closed correction accepted' then raise; end if; end;
end $$;
insert into public.sales_v4_billing_terms(contract_id,effective_month,billing_start,type,minimum_cents,rate_bps,vat_bps)
values('20000000-0000-0000-0000-000000000001','2020-03-01','2020-01-01','percent_only',0,100,2200);
do $$ declare a jsonb;b jsonb;c jsonb;begin
 a:=public.sales_v4_generate_register('2020-03-01');
 if a->'rows'->0->>'basis' <> 'percent_pending_turnover' or (a->'rows'->0->>'total_cents')::bigint<>0 then raise exception 'Percentage-only draft invalid'; end if;
 begin perform public.sales_v4_approve_register('2020-03-01',(a->>'version')::uuid,'2020-04-15',true); raise exception 'Pending percentage approved'; exception when raise_exception then if sqlerrm<>'Percent-only rows require turnover reconciliation before approval' then raise; end if; end;
 b:=public.sales_v4_apply_corrections('2020-03-01',(a->>'version')::uuid,jsonb_build_array(jsonb_build_object('contract_id','20000000-0000-0000-0000-000000000001','client_id','10000000-0000-0000-0000-000000000001','old_base_cents',0,'new_base_cents',0,'reason','Confirmed zero turnover')));
 if b->'rows'->0->>'basis'<>'corrected' then raise exception 'Zero confirmation failed';end if;
 c:=public.sales_v4_approve_register('2020-03-01',(b->>'version')::uuid,'2020-04-15',true);
 if (c->>'total_cents')::bigint<>0 then raise exception 'Unexpected minimum';end if;
end $$;
reset role;
select 'Sales v4 SQL QA passed' as result;
