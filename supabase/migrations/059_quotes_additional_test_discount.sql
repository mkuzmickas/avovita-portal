-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration 059: Persist the Dec 2026 all-inclusive $85/additional-test discount
-- on quotes.
-- ═══════════════════════════════════════════════════════════════════════════════
-- QuoteTotals.additional_test_discount_cad is spread into every quotes.update()
-- call in src/app/api/admin/quotes/**. Without this column Supabase rejects
-- the whole write with "Could not find the 'additional_test_discount_cad'
-- column of 'quotes' in the schema cache" the moment person_count or any
-- line changes.
--
-- Persisting it (not deriving) keeps historical quotes auditable — a quote
-- saved today should still show its multi-test savings line a year from now
-- even if the per-test discount amount ever changes.

alter table public.quotes
  add column if not exists additional_test_discount_cad numeric(10,2) not null default 0;
