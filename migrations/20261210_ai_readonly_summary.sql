-- Scoped, expiring read-only management API. No account is authorized by this migration.
SET LOCAL lock_timeout='5s';
-- These helpers have fully qualified references and no dynamic SQL.
ALTER FUNCTION public.csm_can_access_camp(uuid) SET search_path='';
ALTER FUNCTION public.csm_can_access_launch(uuid) SET search_path='';
ALTER FUNCTION public.csm_can_see_profile(uuid) SET search_path='';
ALTER FUNCTION public.csm_is_active_user() SET search_path='';
ALTER FUNCTION public.csm_is_manager() SET search_path='';
ALTER FUNCTION public.is_active_user() SET search_path='';
ALTER FUNCTION public.is_manager() SET search_path='';
CREATE TABLE sales_v4_private.ai_reader_grants (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 granted_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 CHECK(expires_at>granted_at AND expires_at<=granted_at+interval '90 days')
);
ALTER TABLE sales_v4_private.ai_reader_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sales_v4_private.ai_reader_grants FROM PUBLIC, anon, authenticated;
CREATE FUNCTION sales_v4_private.ai_management_summary(p_month date) RETURNS jsonb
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
 ), firsts AS (
   SELECT contract_id,product_type,min(month) AS first_month FROM ch GROUP BY 1,2
 ), available AS (
   SELECT f.contract_id,f.product_type,coalesce(sum(p.amount),0) AS paid FROM firsts f
   LEFT JOIN pay p ON p.contract_id=f.contract_id AND p.product_type=f.product_type AND p.payment_date>=f.first_month GROUP BY 1,2
 ), ranked AS (
   SELECT ch.*,coalesce(sum(amount) OVER(PARTITION BY contract_id,product_type ORDER BY coalesce(due_date,month),id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS previous
   FROM ch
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
      'Debt is an estimate based on recorded charges and FIFO by contract and product. Earlier receipts are not allocated to the first recorded charge.',
      'Historical sales reflect the current contract register, not an immutable sales event history.',
      'Current client counts reflect today, not the selected historical month.',
      'No individual salaries, contact details, free text, client names, account identifiers or credentials are returned.'
   )
 ) INTO v_result;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION sales_v4_private.ai_management_summary(date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION sales_v4_private.ai_management_summary(date) TO authenticated;
CREATE FUNCTION public.sales_ai_read_summary(p_month date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT sales_v4_private.ai_management_summary(p_month) $$;
REVOKE ALL ON FUNCTION public.sales_ai_read_summary(date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sales_ai_read_summary(date) TO authenticated;
