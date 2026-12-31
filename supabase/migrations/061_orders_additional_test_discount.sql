-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration 061: Persist the Dec 2026 $85/additional-test multi-test saving
-- on orders.
-- ═══════════════════════════════════════════════════════════════════════════════
-- Mirrors migration 059 (which added the same column to quotes). Every
-- confirmed order since the all-inclusive model shipped has silently
-- folded the $85 × (paid_tests − 1) saving into the Stripe coupon
-- without carrying it through to the orders row. Admin surfaces that
-- compute subtotalBeforeTax = linesSubtotal − discount_cad − additional_
-- discount_cad end up with subtotal + GST ≠ total, because the gap sits
-- in Stripe-land with no orders column to hold it.
--
-- Persisted rather than derived so a legacy single-test order (no
-- saving) and a Dec 2026 three-test order (two × $85 off) tell the
-- same story cleanly and historical orders keep whatever value Stripe
-- actually charged against, even if the discount amount ever changes.
--
-- Backfill left at 0. OrderExpandedPanel's rendering gates on > 0, so
-- old rows show the same layout they did before.

alter table public.orders
  add column if not exists additional_test_discount_cad numeric(10,2) not null default 0;
