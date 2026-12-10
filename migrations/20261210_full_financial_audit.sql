-- Audit every charge and management-plan mutation, including manual edits.
-- Existing operation-specific Excel audit events remain intact for traceability.
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION sales_v4_private.audit_change() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND to_jsonb(OLD)=to_jsonb(NEW) THEN RETURN NEW; END IF;
 INSERT INTO public.sales_v4_audit(entity,action,old_data,new_data,actor_id)
 VALUES(TG_TABLE_NAME,TG_OP,
   CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN to_jsonb(OLD) ELSE NULL END,
   CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN to_jsonb(NEW) ELSE NULL END,
   auth.uid());
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sales_v4_private.audit_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER sales_v4_charge_audit AFTER INSERT OR UPDATE OR DELETE
 ON public.sales_finance_charges FOR EACH ROW EXECUTE FUNCTION sales_v4_private.audit_change();
CREATE TRIGGER sales_v4_plan_audit AFTER INSERT OR UPDATE OR DELETE
 ON public.sales_v4_management_plans FOR EACH ROW EXECUTE FUNCTION sales_v4_private.audit_change();
