-- Add a fact-only daily count, without changing activity plans or RLS.
set lock_timeout = '2s';
alter table public.daily_sales
  add column if not exists requisites_fact integer not null default 0 check (requisites_fact >= 0);
notify pgrst, 'reload schema';
