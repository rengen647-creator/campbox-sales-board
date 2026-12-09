alter table public.sales_v4_product_status add column provider_name text not null default '' check (char_length(provider_name)<=160);
comment on column public.sales_v4_product_status.provider_name is 'External acquiring provider; used only by acquiring metadata, not finance or product status.';
