-- Restrict anonymous execution while preserving authenticated RLS helpers.
-- CSM and Sales share the database; preserve all existing manager and employee policies.
SET LOCAL lock_timeout='5s';
REVOKE ALL ON TABLE public.sales_finance_charges FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION
 public.csm_can_access_camp(uuid), public.csm_can_access_launch(uuid),
 public.csm_can_see_profile(uuid), public.csm_is_active_user(), public.csm_is_manager(),
 public.is_active_user(), public.is_manager()
 FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
 public.csm_can_access_camp(uuid), public.csm_can_access_launch(uuid),
 public.csm_can_see_profile(uuid), public.csm_is_active_user(), public.csm_is_manager(),
 public.is_active_user(), public.is_manager()
 TO authenticated;
-- Trigger entry points are not intended to be callable from API clients.
REVOKE EXECUTE ON FUNCTION
 public.csm_handle_new_auth_user(), public.csm_seed_camp_features(),
 public.csm_seed_feature_for_existing_camps(), public.handle_new_user(),
 public.salary_audit_trigger()
 FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.csm_touch_updated_at() SET search_path = '';
ALTER FUNCTION public.csm_auto_activation_date() SET search_path = '';
