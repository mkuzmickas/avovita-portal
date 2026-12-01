-- ─────────────────────────────────────────────────────────────────────────────
-- 052 · panel_component_blurb seeds — Mike-approved batch 2
--
-- Seeds the remaining panel component blurbs after review (approved Dec 2026).
-- See migration 051 for the column definition + Men''s Hormone seed.
--
-- Amendments applied from Mike''s review:
--
--   • GLURA rewritten — the SKU is Glucose, Random (no fasting needed);
--     the proposed "fasting blood sugar baseline" line could mislead
--     a buyer into fasting unnecessarily and reading the result
--     against the wrong reference range.
--
--   • DDITT rewritten — dropped "microclot concerns" framing. That''s
--     contested advocacy language that doesn''t belong on a
--     Mayo-sourced catalogue.
--
--   • EEST / FSH / LH / TTST — overwritten with gender-neutral
--     framings so the shared SKU reads correctly on both Men''s and
--     Women''s Hormone Panels. (CORT / DHEA_ / SHBG1 / STSH kept
--     their 051 Men''s Hormone lines — reviewed as reading fine on
--     both panels.)
--
-- Nested panel note: THYROID_FUNCTION_PANEL appears as a line inside
-- COVID_PANEL at its own $499 bundle price. It intentionally has NO
-- panel_component_blurb row — it''s a panel row, not a single marker,
-- and the PanelBreakdown renders its "Includes 6" chip instead. If
-- someone wanted to reach the Thyroid markers, they open the Thyroid
-- Function Panel product directly.
-- ─────────────────────────────────────────────────────────────────────────────

-- ─── Shared-SKU overwrites (neutral framings) ────────────────────────────────

update public.tests set panel_component_blurb =
  'The primary estrogen. Affects mood, bone health and body composition. Measured in both men and women.'
  where sku = 'EEST';

update public.tests set panel_component_blurb =
  'A pituitary signal. Common in fertility, perimenopause and low-testosterone work-ups.'
  where sku = 'FSH';

update public.tests set panel_component_blurb =
  'The pituitary signal that triggers ovulation in women and testosterone production in men. Pairs with FSH.'
  where sku = 'LH';

update public.tests set panel_component_blurb =
  'Affects libido, energy, muscle and bone health. Measured in both men and women.'
  where sku = 'TTST';

-- ─── Women''s Hormone Panel unique SKUs ──────────────────────────────────────

update public.tests set panel_component_blurb =
  'How your body manages glucose. Common for weight, energy and PCOS work-ups. Fasted draw.'
  where sku = 'INS';

update public.tests set panel_component_blurb =
  'The pituitary hormone behind milk production — also relevant to cycle and fertility outside pregnancy.'
  where sku = 'PRL';

update public.tests set panel_component_blurb =
  'The post-ovulation hormone. Common for cycle regularity, fertility and early-pregnancy support.'
  where sku = 'PGSN';

update public.tests set panel_component_blurb =
  'Thyroid''s primary output. Pairs with TSH for a fuller thyroid picture.'
  where sku = 'T4FT4';

-- ─── Thyroid Function Panel unique SKUs ─────────────────────────────────────

update public.tests set panel_component_blurb =
  'The inactive mirror of T3. Common when standard thyroid tests read normal but symptoms persist.'
  where sku = 'FRT3S';

update public.tests set panel_component_blurb =
  'The circulating form of your active thyroid hormone.'
  where sku = 'T3';

update public.tests set panel_component_blurb =
  'The usable fraction of T3. Common when weight, energy or temperature regulation feels off.'
  where sku = 'T3FR';

update public.tests set panel_component_blurb =
  'Screens for Hashimoto''s and Graves''. Common with family history or borderline TSH.'
  where sku = 'TAB';

-- ─── Basic Metabolic Panel ──────────────────────────────────────────────────

update public.tests set panel_component_blurb =
  'Electrolyte that governs muscle and nerve function. Pairs with sodium.'
  where sku = 'KS';

update public.tests set panel_component_blurb =
  'Fluid balance and nerve function. Pairs with potassium.'
  where sku = 'NAS';

update public.tests set panel_component_blurb =
  'An electrolyte that moves with sodium. Part of the blood-pressure and acid-base picture.'
  where sku = 'CL';

update public.tests set panel_component_blurb =
  'A kidney marker. Pairs with creatinine to read filtration.'
  where sku = 'BUN';

update public.tests set panel_component_blurb =
  'The standard kidney filtration estimate.'
  where sku = 'CRTS1';

update public.tests set panel_component_blurb =
  'Bone and nerve mineral. Common for bone health and parathyroid work-ups.'
  where sku = 'CA';

-- GLURA — Mike''s rewrite replacing the fasting-biased proposal.
update public.tests set panel_component_blurb =
  'A snapshot of your blood sugar at the time of draw. No fasting needed.'
  where sku = 'GLURA';

-- ─── Comprehensive Metabolic Panel add (BMP components shared above) ────────

update public.tests set panel_component_blurb =
  'Albumin and total protein — reads liver function and hydration status.'
  where sku = 'LIVPR';

-- ─── Vitamin & Minerals Essential (also seeds Fatigue Bundle SKUs) ──────────

update public.tests set panel_component_blurb =
  'Your stored iron. Often the first thing to drop before standard iron tests change.'
  where sku = 'FERR1';

update public.tests set panel_component_blurb =
  'The mineral your thyroid needs to make hormone.'
  where sku = 'IOD';

update public.tests set panel_component_blurb =
  'Current circulating iron plus binding capacity — the active iron picture.'
  where sku = 'SFEC';

update public.tests set panel_component_blurb =
  'Common for sleep, muscle cramps and migraine work-ups.'
  where sku = 'MGS';

update public.tests set panel_component_blurb =
  'A thyroid and immune cofactor. Deficiency is common on low-variety diets.'
  where sku = 'SEWB';

update public.tests set panel_component_blurb =
  'The standard 25-OH vitamin D. Common for mood, bone health and immune support.'
  where sku = '25HDN';

update public.tests set panel_component_blurb =
  'Two nerve and energy vitamins read together. Common for fatigue and brain fog.'
  where sku = 'FB12';

update public.tests set panel_component_blurb =
  'Common for immune health, taste and smell, and skin.'
  where sku = 'ZN_S';

-- ─── Vitamins & Minerals Advanced (unique SKUs) ─────────────────────────────

update public.tests set panel_component_blurb =
  'Trace mineral involved in glucose metabolism.'
  where sku = 'CRS';

update public.tests set panel_component_blurb =
  'Common when thyroid or iron markers look off. Pairs with zinc.'
  where sku = 'CUS1';

update public.tests set panel_component_blurb =
  'Fat-soluble vitamins. Common with low-fat or vegan diets.'
  where sku = 'VITAE';

update public.tests set panel_component_blurb =
  'A nerve and energy vitamin. Common with high alcohol intake or carb-heavy diets.'
  where sku = 'TDP';

update public.tests set panel_component_blurb =
  'Energy metabolism and migraine prevention.'
  where sku = 'VITB2';

update public.tests set panel_component_blurb =
  'Cholesterol and energy metabolism.'
  where sku = 'VITB3';

update public.tests set panel_component_blurb =
  'Adrenal and energy cofactor.'
  where sku = 'FPAB';

update public.tests set panel_component_blurb =
  'Mood, PMS, nerve function. Common for premenstrual symptom work-ups.'
  where sku = 'B6PRO';

update public.tests set panel_component_blurb =
  'Hair, skin and nail health.'
  where sku = 'FBIOT';

update public.tests set panel_component_blurb =
  'Bone and clotting. Common on long-term warfarin or with osteopenia work-up.'
  where sku = 'VITK1';

-- ─── Long Covid / Vaccine Injury Panel ──────────────────────────────────────

update public.tests set panel_component_blurb =
  'Measures antibodies to the SARS-CoV-2 spike protein — infection or vaccination exposure.'
  where sku = 'COVSQ';

update public.tests set panel_component_blurb =
  'A non-specific inflammation marker. Common in post-infection work-ups.'
  where sku = 'CRP';

update public.tests set panel_component_blurb =
  'Screens for autoimmunity. Common when symptoms suggest immune dysregulation.'
  where sku = 'ANA2';

-- DDITT — Mike''s rewrite, dropping the microclot framing.
update public.tests set panel_component_blurb =
  'A clotting-fragment marker. Common in post-infection work-ups.'
  where sku = 'DDITT';

update public.tests set panel_component_blurb =
  'Stress-response hormone. Common for post-infection fatigue and HPA-axis work-ups.'
  where sku = 'CORTO';
