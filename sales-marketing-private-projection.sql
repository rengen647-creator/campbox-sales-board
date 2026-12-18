begin;
alter function public.sales_marketing_snapshot(date) set schema sales_v4_private;
revoke all on function sales_v4_private.sales_marketing_snapshot(date) from public,anon;
grant execute on function sales_v4_private.sales_marketing_snapshot(date) to authenticated;
create function public.sales_marketing_snapshot(p_month date) returns jsonb language sql stable security invoker set search_path='' as $$
 select sales_v4_private.sales_marketing_snapshot(p_month)
$$;
revoke all on function public.sales_marketing_snapshot(date) from public,anon;
grant execute on function public.sales_marketing_snapshot(date) to authenticated;
commit;