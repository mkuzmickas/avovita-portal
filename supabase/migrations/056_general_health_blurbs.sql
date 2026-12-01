-- ─────────────────────────────────────────────────────────────────────────────
-- 056 · panel_component_blurb seeds for the General Health – Essential SKUs
--
-- Covers the five SKUs introduced by GENERAL_HEALTH_ESSENTIAL that don't
-- already carry a blurb from 051/052 (BASIC_METABOLIC_PANEL, 25HDN, STSH,
-- SFEC are already covered).
--
-- Amendments applied from Mike's review:
--
--   • LPSC1 — dropped "statin decisions" framing. A self-ordered lipid
--     panel isn't the basis for a prescribing decision, and implying
--     otherwise is a line AvoVita shouldn't be on.
--
--   • GGT — softened "alcohol use" framing. Clinically accurate but on
--     a General Health panel it reads as though the test is there to
--     catch the buyer out — a reason not to buy. Replaced with
--     "when the liver is under stress."
--
--   • FRT4 — differentiated from T3FR ("usable fraction of T3…") and
--     T4FT4 ("Thyroid's primary output. Pairs with TSH…"). The three
--     were converging on "usable fraction" / "pairs with TSH" phrasing
--     and would read as near-duplicates if ever compared side-by-side.
--     FRT4 now anchors on "biologically active" + "tissue-level
--     availability" so each line stakes a different concept.
--
-- CBC and URIC seed verbatim from Mike's approved proposals.
-- ─────────────────────────────────────────────────────────────────────────────

update public.tests set panel_component_blurb =
  'A full blood count. Common for fatigue, infection check-ups and general health baselines.'
  where sku = 'CBC';

update public.tests set panel_component_blurb =
  'Cholesterol baseline — total, LDL, HDL and triglycerides. Common for heart-health check-ups and tracking changes over time.'
  where sku = 'LPSC1';

update public.tests set panel_component_blurb =
  'The free, biologically active T4. Reads tissue-level availability rather than total hormone.'
  where sku = 'FRT4';

update public.tests set panel_component_blurb =
  'A marker for gout risk and kidney work-up. Common with joint pain or metabolic work-ups.'
  where sku = 'URIC';

update public.tests set panel_component_blurb =
  'A sensitive liver enzyme. Often the first marker to rise when the liver is under stress.'
  where sku = 'GGT';
