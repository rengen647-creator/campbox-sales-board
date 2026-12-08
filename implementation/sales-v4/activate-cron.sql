-- Run only after production backup, schema migration and verification.
-- No automatic approval: this creates a minimum/fixed draft for the previous month.
select cron.schedule('sales-v4-draft-monthly','0 4 1 * *',
$$select public.sales_v4_generate_register((date_trunc('month',now() at time zone 'Europe/Moscow')-interval '1 month')::date);$$);
-- Verify: select jobid,jobname,schedule,active from cron.job where jobname='sales-v4-draft-monthly';
-- Rollback scheduler only: select cron.unschedule('sales-v4-draft-monthly');
