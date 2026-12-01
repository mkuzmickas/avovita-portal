-- ─────────────────────────────────────────────────────────────────────────────
-- 057 · Deactivate ten unpriced tests that cannot be bought
--
-- All ten rows were listed on /tests at $0 with no wholesale cost on file —
-- effectively visible but unpurchasable. F11DX alone took 32 views and zero
-- adds last month. Keeping them active was costing pageviews that filtered
-- themselves back out at an empty price.
--
-- Mike's call (Dec 2026):
--   • FMETN — Metformin Plasma: kept and priced manually in /admin/tests.
--   • Everything else below: deactivate.
--
-- Only setting active = false. Rows stay in the database so historical
-- order_lines, Mayo invoice mapping and panel_tests references remain
-- intact; they just drop out of the public catalogue and the admin
-- active-only filter.
--
-- Food IgG tests (FPIAP, FRICE, FSESG) in particular: AAAAI advises against
-- IgG panels for food intolerance work-ups. Removing them also removes a
-- support-ticket category.
-- ─────────────────────────────────────────────────────────────────────────────

update public.tests
  set active = false,
      updated_at = now()
  where sku in (
    'F11DX',   -- 11-Desoxycortisol
    'FACES',   -- Acetoacetate
    'CRE2',    -- Creatinine, Urine
    'FIL8S',   -- Interleukin-8, Serum
    'NUTHX',   -- Hazelnut-Food Components, IgE, Serum
    'FPIAP',   -- Pineapple IgG
    'FQUIN',   -- Quinoa IgE
    'FRICE',   -- Rice IgG
    'FSESG',   -- Sesame Seed IgG
    'TREE4'    -- Tree Panel #4, Serum
  );
