-- ─────────────────────────────────────────────────────────────────────────────
-- 053 · Recategorise GLURA + HBA1C
--
-- Both tests were filed under "Hormones", which is factually wrong (neither
-- glucose nor glycated haemoglobin is a hormone) and lands them in the wrong
-- catalogue filter on /tests.
--
-- Kept at the same taxonomy node as the metabolic panels
-- (BASIC_METABOLIC_PANEL / COMPREHENSIVE_METABOLIC_PANEL already live under
-- "Kidney, Liver & Pancreas") so a buyer filtering for metabolic markers
-- finds glucose next to the panels that contain it, not next to oestradiol.
-- ─────────────────────────────────────────────────────────────────────────────

update public.tests
  set category = 'Kidney, Liver & Pancreas'
  where sku in ('GLURA', 'HBA1C');
