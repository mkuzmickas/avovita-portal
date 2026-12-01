-- ─────────────────────────────────────────────────────────────────────────────
-- 054 · Seed COVID_PANEL.panel_tests with its 6 components
--
-- COVID_PANEL (Long Covid / Vaccine Injury Panel) was listed on /tests but had
-- no panel_tests entries populated, so the new PanelBreakdown component had
-- nothing to render on its detail view. Seeding from the Jane Panels
-- spreadsheet Mike verified:
--
--   COVSQ                     Spike Protein Semi-Quantitative     $159
--   CRP                       C-Reactive Protein                  $115
--   ANA2                      Antinuclear Antibodies              $115
--   DDITT                     D-Dimer                             $199
--   THYROID_FUNCTION_PANEL    Thyroid Function Panel (nested)     $499
--   CORTO                     Cortisol, Free and Total            $199
--
-- Row order matches the Jane sheet so PanelBreakdown renders them in the
-- same sequence Mike's billing spreadsheet uses.
--
-- Nesting rule: THYROID_FUNCTION_PANEL enters as a SINGLE line at its own
-- $499 bundle price — not expanded into its 6 underlying markers. The
-- Thyroid Panel is a real product purchasable at $499, so $1,286 is what the
-- pieces genuinely cost (parts $1,286, bundle $999, save $287 → 22% badge).
-- Expanding it into $839 of markers would show 39% and invite the buyer to
-- check the arithmetic against the real Thyroid Panel price.
-- ─────────────────────────────────────────────────────────────────────────────

update public.tests
  set panel_tests = '[
    {"name":"Spike Protein Semi-Quantitative","code":"COVSQ"},
    {"name":"C-Reactive Protein","code":"CRP"},
    {"name":"Antinuclear Antibodies","code":"ANA2"},
    {"name":"D-Dimer","code":"DDITT"},
    {"name":"Thyroid Function Panel","code":"THYROID_FUNCTION_PANEL"},
    {"name":"Cortisol, Free and Total","code":"CORTO"}
  ]'::jsonb
  where sku = 'COVID_PANEL';
