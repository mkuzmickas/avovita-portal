-- ─────────────────────────────────────────────────────────────────────────────
-- 055 · Seed GENERAL_HEALTH_ESSENTIAL components + Mayo billing codes
--
-- Mike inserted the test row manually (sku=GENERAL_HEALTH_ESSENTIAL,
-- price=$899, cost=$469, search_priority=100). This migration seeds the two
-- array columns the PanelBreakdown + Mayo invoice matcher need to actually
-- recognise it as a panel:
--
--   panel_tests    — JSON {name, code} rows rendered by PanelBreakdown on
--                    /tests. Nine lines in the order the Jane Panels sheet
--                    uses. "Basic Metabolic Panel" is a nested AvoVita panel
--                    (code BASIC_METABOLIC_PANEL, not the Mayo billing code
--                    BMAMA) so it renders as one line at its own $349 bundle
--                    price with an "Includes 7" chip — same convention as
--                    the Thyroid Function Panel inside COVID_PANEL.
--
--   mayo_test_ids  — flat list of Mayo billing codes for the invoice matcher.
--                    FLATTENED across the nested BMP so Mayo invoice lines
--                    for any inner marker (KS, NAS, CL, BUN, CRTS1, CA,
--                    GLURA) score a hit against this panel.
--
-- Savings math (live-computed from catalogue, informational only):
--   parts = 175 + 349 + 159 + 105 + 115 + 120 + 125 + 115 + 125 = $1,388
--   bundle = $899
--   save = $489 (35%) — above the 20% badge threshold
--
-- Tuesday-only collection: the panel contains CBC and (via nested BMP)
-- Potassium. Both have same-day Mayo ship requirements. The cart's
-- SCHEDULE_ACK_TESTS registers this panel SKU in a separate code change
-- (not a migration) so the booking-notice modal fires on add.
-- ─────────────────────────────────────────────────────────────────────────────

update public.tests
  set panel_tests = '[
    {"name":"Complete Blood Count","code":"CBC"},
    {"name":"Basic Metabolic Panel","code":"BASIC_METABOLIC_PANEL"},
    {"name":"Lipid Panel","code":"LPSC1"},
    {"name":"25-Hydroxyvitamin D (D2, D3)","code":"25HDN"},
    {"name":"T4 (Thyroxine) Free","code":"FRT4"},
    {"name":"Thyroid Stimulating Hormone","code":"STSH"},
    {"name":"Uric Acid","code":"URIC"},
    {"name":"Gamma Glutamyl Transferase","code":"GGT"},
    {"name":"Iron and Total Iron Binding Capacity","code":"SFEC"}
  ]'::jsonb
  where sku = 'GENERAL_HEALTH_ESSENTIAL';

update public.tests
  set mayo_test_ids = '{CBC,KS,NAS,CL,BUN,CRTS1,CA,GLURA,LPSC1,25HDN,FRT4,STSH,URIC,GGT,SFEC}'
  where sku = 'GENERAL_HEALTH_ESSENTIAL';
