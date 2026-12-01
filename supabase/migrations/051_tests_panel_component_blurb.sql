-- ─────────────────────────────────────────────────────────────────────────────
-- 051 · tests.panel_component_blurb — short one-liner for panel detail rows
--
-- The public /tests panel detail used to render tests.description (the main
-- admin-maintained marketing copy) inside each component row, truncated at
-- ~140 characters with an ellipsis. Mike's Dec 2026 panel-page refinements
-- note flagged three problems:
--   • every row read roughly the same,
--   • none of them helped a visitor decide,
--   • trailing ellipsis made the page look unfinished on mobile.
--
-- The copy the voice should match already exists in the Vitality Check modal:
--   "Common for athletes, women, anyone tracking energy / anemia."
-- That answers "is this me?" in nine words.
--
-- This column holds that per-test blurb. One line, descriptive (never
-- diagnostic), says what the test measures AND who commonly orders it.
-- 120-char cap keeps mobile from wrapping. Null renders no blurb — the
-- row shows just the test name + SKU + price + Add. Never falls back to
-- the generic description.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.tests
  add column if not exists panel_component_blurb text;

comment on column public.tests.panel_component_blurb is
  'Short (<=120 char) one-line description used in PanelBreakdown component rows on /tests. Says what the test measures AND who commonly orders it. Descriptive not diagnostic. Null renders no blurb (does not fall back to description).';

-- ─── Seed: Men''s Hormone Panel (verbatim from Mike''s panel-page spec) ────────
-- The reviewed-and-approved copy for the Men''s Hormone Panel component list.
-- Lines for other panels (Women''s Hormone, Thyroid, BMP, CMP, Vit&Min
-- Essential, Vit&Min Advanced, Fatigue, COVID) are proposed for Mike''s
-- review in the Pass 2 handover and will seed in a follow-up migration once
-- approved.

update public.tests set panel_component_blurb =
  'An adrenal androgen. Often ordered when testosterone reads normal but symptoms don''t.'
  where sku = 'ANST';

update public.tests set panel_component_blurb =
  'Your morning stress hormone. Common for fatigue, poor sleep, stubborn weight.'
  where sku = 'CORT';

update public.tests set panel_component_blurb =
  'The precursor your body converts into other hormones. Declines steadily with age.'
  where sku = 'DHEA_';

update public.tests set panel_component_blurb =
  'The potent form of testosterone. Relevant to hair loss and prostate symptoms.'
  where sku = 'DHTS';

update public.tests set panel_component_blurb =
  'Men make estrogen too. Levels affect mood, energy and body composition.'
  where sku = 'EEST';

update public.tests set panel_component_blurb =
  'A pituitary signal. Common when looking at fertility or low testosterone.'
  where sku = 'FSH';

update public.tests set panel_component_blurb =
  'Affects recovery, body composition and sleep quality. Fasted draw.'
  where sku = 'HGH';

update public.tests set panel_component_blurb =
  'The pituitary signal that drives testosterone production. Pairs with FSH.'
  where sku = 'LH';

update public.tests set panel_component_blurb =
  'Prostate screening. Standard from your 40s, earlier with family history.'
  where sku = 'PSAFT';

update public.tests set panel_component_blurb =
  'Determines how much of your testosterone is actually usable.'
  where sku = 'SHBG1';

update public.tests set panel_component_blurb =
  'Thyroid function. Common for metabolism, weight, energy, temperature.'
  where sku = 'STSH';

update public.tests set panel_component_blurb =
  'The baseline. Mood, strength, libido, energy, bone health.'
  where sku = 'TTST';
