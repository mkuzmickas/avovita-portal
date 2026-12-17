-- ─────────────────────────────────────────────────────────────────────────────
-- 058 · All-inclusive pricing — bake the FloLabs collection cost into every
--      test price, migrate from a separate "+$85 collection fee" line to a
--      cart-level "$85 off per additional test" discount.
--
-- Economic model (Dec 2026):
--   • FloLabs now charges AvoVita $94 per collection (up from $85).
--   • Each active, priced test gets +$95 added to its catalogue price —
--     the first test in any cart effectively covers the $94 FloLabs fee
--     plus $1 margin.
--   • At cart time, carts with 2+ tests get back $85 per additional test
--     (handled in src/lib/checkout/totals.ts, not here). Net effect:
--     +$10 captured per additional test vs. current pricing.
--
-- This migration is idempotent-safe: the single UPDATE statement only
-- touches rows whose pre-inclusive price hasn't been stashed yet. Re-running
-- the migration is a no-op.
--
-- Rollback: set price_cad = price_cad_pre_inclusive where that column is
-- populated. A single UPDATE reverts the entire catalogue.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.tests
  add column if not exists price_cad_pre_inclusive numeric(10, 2);

comment on column public.tests.price_cad_pre_inclusive is
  'Pre-migration client price, stashed by migration 058 before baking the FloLabs collection cost into price_cad. Non-null rows are the rows the all-inclusive uplift applied to. One-shot rollback is UPDATE tests SET price_cad = price_cad_pre_inclusive WHERE price_cad_pre_inclusive IS NOT NULL.';

update public.tests
  set price_cad_pre_inclusive = price_cad,
      price_cad               = price_cad + 95
  where active = true
    and price_cad is not null
    and price_cad > 0
    and price_cad_pre_inclusive is null;
