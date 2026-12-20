-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration 060: Ask AvoVita corrections pass
-- ═══════════════════════════════════════════════════════════════════════════════
-- Three threads of catalogue work, batched to land together so the live
-- test directory the chatbot sees in prod matches the system prompt
-- changes that went out in commits ad1ac51 + 5606bd8 on 2026-12-20:
--
-- 1. Acute-care markers → contact-form only.
--    Troponin I (HSTNI), Procalcitonin (PRCAL) and Lactate (LACS1) are
--    hospital-floor tests where results are read in real time. A home
--    draw with a multi-day turnaround cannot serve the clinical contexts
--    they are used in, so they come out of the public cart. Deactivated
--    here; prompt-side the Acute-care markers section tells the bot to
--    route enquiries to the contact form.
--
-- 2. FOBT description still quoted the retired $85 collection fee.
--    Rewritten to describe the kit economics under the Dec 2026 all-
--    inclusive model — the kit price covers two-way courier, no
--    phlebotomist visit.
--
-- 3. Descriptions added for 44 tests that had none.
--    Mike signed off on the drafts in ask-avovita-missing-descriptions.md
--    (website-Claude audit, 2026-12-20). Format follows the chat
--    normaliser's expectations: prose paragraph, kept under the ~600-char
--    cap so the whole line survives into the directory block. Pattern:
--    "{measures}. Ordered when: {X}. Not for: {Y}." Every entry is
--    guarded WHERE description IS NULL so a prior manual edit by an
--    admin is never clobbered by a re-run.
-- ═══════════════════════════════════════════════════════════════════════════════

-- ─── 1. Acute-care markers → contact-form only ────────────────────────
update public.tests set active = false where sku in ('HSTNI','PRCAL','LACS1');

-- ─── 2. FOBT description rewrite ─────────────────────────────────────
update public.tests set description =
'Screens for hidden blood in the stool — a potential early sign of colorectal cancer, polyps, or gastrointestinal bleeding. This is the immunochemical (FIT) version of fecal occult blood testing: more accurate than older guaiac-based tests, and no dietary restrictions before collection.

How it works: You collect the sample at home using a kit we arrange. The kit price covers two-way courier — a collection kit delivered to your door and pickup of your completed sample for shipping to Mayo Clinic Laboratories. No phlebotomist visit required. Commonly ordered as part of annual colorectal screening, especially for adults 45 and older or those with a family history of gastrointestinal cancers. Not a replacement for colonoscopy, but widely used as a routine screening tool.'
where sku = 'FOBT';

-- ─── 3. Descriptions for 44 previously-blank tests ────────────────────
-- Hematology & coagulation
update public.tests set description = 'Measures the functional activity of clotting factor V. Ordered when: investigating an unexplained bleeding tendency, a prolonged clotting time, or a suspected inherited factor deficiency. Not for: this is NOT the Factor V Leiden test. Factor V Leiden (F5DNA) is a genetic variant linked to abnormal clotting; this measures how well the factor works and is used for bleeding, not clotting, questions.' where sku = 'FACTV' and description is null;

update public.tests set description = 'Measures the functional activity of clotting factor VIII. Ordered when: investigating a bleeding tendency, easy bruising, or a family history of haemophilia A. Also raised as an acute-phase reactant. Not for: a single result can be misleading — factor VIII rises with stress, pregnancy, exercise and inflammation, so a normal value during illness does not exclude a mild deficiency.' where sku = 'F8A' and description is null;

update public.tests set description = 'Measures circulating VIP, a hormone produced by certain neuroendocrine tumours. Ordered when: investigating severe, persistent watery diarrhoea when a hormone-secreting tumour is suspected. Not for: a rare-tumour test, not a general digestive work-up. Ordinary diarrhoea does not warrant it.' where sku = 'VIP' and description is null;

-- Kidney, liver & pancreas
update public.tests set description = 'Measures haptoglobin, the protein that binds free haemoglobin released when red cells break down. Ordered when: investigating suspected haemolysis — red cells being destroyed faster than they are made — usually alongside LDH and a reticulocyte count. Not for: haptoglobin is also an acute-phase protein, so inflammation can mask haemolysis by pushing it up. Does not identify the cause of haemolysis.' where sku = 'HAPT' and description is null;

update public.tests set description = 'Measures IgG autoantibodies to F-actin. Ordered when: investigating suspected autoimmune hepatitis, usually after abnormal liver enzymes. Not for: a positive result supports but does not establish autoimmune hepatitis — diagnosis needs liver enzymes, other autoantibodies and often a biopsy.' where sku = 'FACT' and description is null;

update public.tests set description = 'Measures the titre of antibodies against smooth muscle. Ordered when: investigating suspected autoimmune liver disease with unexplained enzyme elevation. Not for: low titres occur in healthy people and in other liver conditions. Not a standalone diagnosis. The Autoimmune Liver Disease Panel (ALDG2) covers this marker alongside ANA and AMA.' where sku = 'SMAT' and description is null;

update public.tests set description = 'Measures IgG autoantibodies to Jo-1 (histidyl-tRNA synthetase). Ordered when: investigating suspected inflammatory muscle disease — muscle weakness with raised muscle enzymes, particularly alongside interstitial lung disease. Not for: a negative Jo-1 does not exclude myositis; it is one antibody among several. Already included in the Connective Tissue Diseases Cascade (CTDC).' where sku = 'JO1' and description is null;

update public.tests set description = 'Measures blood pyruvate, usually read as a lactate-to-pyruvate ratio. Ordered when: investigating a suspected inherited metabolic or mitochondrial disorder, typically alongside lactate. Not for: only interpretable with a simultaneous lactate drawn under the same conditions. Order the two together or the result means little.' where sku = 'PYR' and description is null;

update public.tests set description = 'Measures orotic acid excreted in urine. Ordered when: investigating a suspected urea cycle disorder, usually after an unexplained raised ammonia. Not for: a specialist metabolic test. Does not assess general kidney or liver function.' where sku = 'OROT' and description is null;

-- Hormones & thyroid
update public.tests set description = 'Measures estrone (E1), the predominant oestrogen after menopause. Ordered when: assessing oestrogen status after menopause, or on oestrogen therapy where estradiol alone gives an incomplete picture. Not for: estradiol (EEST) is the more useful single marker before menopause. If you want both, the fractionated panel (ESTF) reports E1 and E2 together.' where sku = 'E1' and description is null;

update public.tests set description = 'Measures the main carrier protein for thyroid hormone in blood. Ordered when: working out why total T4 or T3 looks abnormal while the free hormones and TSH do not — pregnancy, oestrogen therapy and inherited variants all shift TBG. Not for: does not measure thyroid function. TSH (STSH) and free T4 (FRT4) do that. This explains a discrepancy; it does not diagnose a thyroid problem.' where sku = 'TBGI' and description is null;

-- Vitamins, minerals & metals
update public.tests set description = 'Measures serum folate. Ordered when: investigating fatigue, macrocytic anaemia, or a diet low in leafy greens and fortified grains. Not for: serum folate reflects recent intake and can look normal despite depleted stores; it moves with a single meal. B12 and folate are almost always read together — Vitamin B12 and Folate (FB12) covers both and is usually the better order.' where sku = 'FOL' and description is null;

update public.tests set description = 'Measures copper excreted over 24 hours. Ordered when: investigating suspected Wilson''s disease, usually alongside serum copper and ceruloplasmin. Not for: requires a complete 24-hour collection — a missed void invalidates it. Does not assess copper nutritional status; serum copper (CUS1) is the test for that. Client is responsible for obtaining a 24-hour collection container.' where sku = 'CUU' and description is null;

update public.tests set description = 'Measures the loosely bound ("free") fraction of serum copper not held by ceruloplasmin. Ordered when: specialist assessment of copper overload, usually when Wilson''s disease is already under investigation. Not for: not a first-line copper test. Start with serum copper (CUS1) and ceruloplasmin (CERS) — both far cheaper.' where sku = 'LBCS' and description is null;

update public.tests set description = 'Measures serum vitamin K1 (phylloquinone). Ordered when: assessing vitamin K status with bone-density concerns, fat malabsorption, or long-term warfarin. Not for: does not measure clotting ability. If the question is whether blood is clotting normally, that is PT/INR (PTTP). Levels swing widely with recent diet.' where sku = 'VITK1' and description is null;

update public.tests set description = 'Measures serum nickel. Ordered when: assessing occupational or environmental nickel exposure, or monitoring metal release from an implant. Not for: does NOT diagnose nickel contact allergy — that is a dermatology patch test, which AvoVita does not offer. This measures metal in blood, not immune reaction to it.' where sku = 'NIS' and description is null;

update public.tests set description = 'Measures serum gadolinium, the contrast agent used in MRI. Ordered when: assessing retention after MRI contrast, particularly with impaired kidney function or repeated scans. Not for: does not establish that retained gadolinium is causing any symptom. The relationship between retention and symptoms is not settled, and a number here will not resolve it.' where sku = 'GDS' and description is null;

update public.tests set description = 'Measures a breakdown of lipoprotein fractions beyond a standard lipid panel. Ordered when: investigating an unusual cholesterol pattern or suspected inherited lipid disorder. Not for: not a first cholesterol test. Lipid Panel (LPSC1) is the baseline; Cardiovascular Risk Marker Panel (CRMP1) is the broad risk picture.' where sku = 'LMPP' and description is null;

update public.tests set description = 'Measures serum sodium. Ordered when: rarely ordered alone — assessing fluid balance, or following a known electrolyte problem. Not for: sodium in isolation tells you little. It is a component of both the Basic Metabolic Panel and the Comprehensive Metabolic Panel, which read it against potassium, chloride and kidney markers. Recommend the panel.' where sku = 'NAS' and description is null;

-- Immunology & genetics
update public.tests set description = 'Measures total IgE across all allergens combined. Ordered when: a broad first look at whether the immune system is running an allergic pattern, or in suspected parasitic infection and certain immune disorders. Not for: does NOT identify what someone is allergic to. A normal total IgE does not exclude a specific allergy, and a raised one does not confirm any particular trigger. For a named suspect, order the single-allergen IgE for that allergen.' where sku = 'IGE' and description is null;

update public.tests set description = 'Measures the four IgG subclasses (IgG1–4) separately. Ordered when: investigating recurrent infections where total immunoglobulins are normal but an immune deficiency is still suspected. Not for: subclass deficiency is common in healthy people and does not by itself explain recurrent infection. Total immunoglobulins (IMMG) is the appropriate first test.' where sku = 'IGGS' and description is null;

update public.tests set description = 'Measures IgG4 specifically. Ordered when: investigating suspected IgG4-related disease — unexplained organ swelling, fibrosis or inflammation. Not for: NOT a food-sensitivity test. IgG4 to foods is a different assay (the ArminLabs FoodScreen range) and the two get confused. A raised IgG4 here does not indicate food intolerance.' where sku = 'IGGS4' and description is null;

update public.tests set description = 'Measures IgA antibodies to deamidated gliadin peptides. Ordered when: coeliac investigation. Not for: ONLY valid while still eating gluten. Antibodies fall on a gluten-free diet, so a negative result in someone already avoiding gluten means nothing. Tissue Transglutaminase (TSTGP) is the standard first-line coeliac test and covers both IgA and IgG.' where sku = 'DAGL' and description is null;

update public.tests set description = 'Measures IgG antibodies to deamidated gliadin peptides. Ordered when: coeliac investigation, particularly useful in people who are IgA deficient and in young children. Not for: ONLY valid while still eating gluten. Antibodies fall on a gluten-free diet, so a negative result in someone already avoiding gluten means nothing. Tissue Transglutaminase (TSTGP) is the standard first-line coeliac test and covers both IgA and IgG.' where sku = 'DGGL' and description is null;

update public.tests set description = 'Measures IgG antibodies to gluten. Ordered when: exploring a suspected non-coeliac reaction to gluten. Not for: NOT a coeliac test and NOT diagnostic of gluten intolerance — IgG antibodies to foods reflect exposure, not disease. For coeliac, order Tissue Transglutaminase (TSTGP). Be straight about this: it is frequently bought in the belief that it diagnoses coeliac disease.' where sku = 'FGLUT' and description is null;

update public.tests set description = 'Measures antibodies to SS-A/Ro and SS-B/La. Ordered when: investigating suspected Sjögren''s syndrome — persistent dry eyes and dry mouth — or as part of a lupus work-up. Not for: a negative result does not exclude Sjögren''s; a meaningful proportion of cases are antibody-negative. Already included in the Connective Tissue Diseases Cascade (CTDC).' where sku = 'SSAB' and description is null;

update public.tests set description = 'Measures whether HHV-6 viral DNA is detectable in blood. Ordered when: investigating suspected active HHV-6 in an immunocompromised person, under a physician''s direction. Not for: nearly everyone carries HHV-6 after early childhood, and the virus can integrate into host DNA, so a positive does not establish active infection or explain chronic symptoms.' where sku = 'FHHV6' and description is null;

update public.tests set description = 'Measures Lyso-Gb3, a biomarker of Fabry disease. Ordered when: investigating suspected Fabry disease, or monitoring someone already diagnosed. Not for: a rare-disease test. Diagnosis also needs enzyme activity and genetic testing. Not part of any general work-up.' where sku = 'LGB3S' and description is null;

update public.tests set description = 'Measures NSE, a tumour marker associated with neuroendocrine tumours and small-cell lung cancer. Ordered when: monitoring a diagnosed neuroendocrine tumour, under oncology direction. Not for: NOT a cancer screening test. Haemolysis of the sample falsely raises it, and it is elevated in non-cancerous conditions.' where sku = 'NSE' and description is null;

update public.tests set description = 'Measures a panel of antibodies associated with inflammatory bowel disease, used to help distinguish Crohn''s from ulcerative colitis. Ordered when: supporting an IBD investigation already under way. Not for: does not diagnose IBD and does not exclude it — diagnosis is made endoscopically. Not a first test for digestive symptoms; faecal calprotectin and colonoscopy come first, and AvoVita does not offer either.' where sku = 'IBDP2' and description is null;

update public.tests set description = 'Measures a calculated score from several blood markers estimating liver fibrosis and inflammation. Ordered when: assessing liver scarring non-invasively in known fatty liver disease or chronic hepatitis. Not for: an estimate, not a biopsy. Several conditions — including Gilbert''s syndrome and haemolysis — distort the score.' where sku = 'FIBRO' and description is null;

update public.tests set description = 'Measures IgG antibodies to moulds and organic antigens that cause hypersensitivity pneumonitis. Ordered when: investigating a persistent cough or breathlessness with suspected exposure — mouldy hay, bird keeping, humidifiers, hot tubs. Not for: antibodies show exposure, not disease. Many exposed people test positive without lung involvement, and diagnosis needs imaging and lung function testing.' where sku = 'FHSPP' and description is null;

-- Allergy & sensitivity
update public.tests set description = 'Measures IgE antibodies to a group of feather allergens. Ordered when: respiratory symptoms with exposure to birds or down bedding. Not for: sensitisation is not the same as clinical allergy.' where sku = 'FETH2' and description is null;

update public.tests set description = 'Measures IgE antibodies to venoms of common stinging insects. Ordered when: after a significant reaction to a sting, or before considering venom immunotherapy. Not for: does NOT predict how severe a future sting reaction will be. Anyone who has had a severe reaction needs an allergist and an adrenaline auto-injector — a blood test is not the priority.' where sku = 'INSEC' and description is null;

update public.tests set description = 'Measures IgE antibodies to year-round indoor inhalant allergens — dust mite, moulds, animal danders. Ordered when: perennial nasal or asthma symptoms with no seasonal pattern. Not for: covers indoor allergens only; for pollens use the Seasonal Inhalants profile (SEAS).' where sku = 'NSIP' and description is null;

update public.tests set description = 'Measures IgG antibodies to a defined group of fish and shellfish. Ordered when: exploring suspected delayed food reactions. Not for: IgG to foods indicates exposure, NOT allergy. Major allergy bodies do not support IgG food testing for diagnosing intolerance. If the question is true food allergy, that is IgE testing.' where sku = 'FFSPG' and description is null;

update public.tests set description = 'Measures IgG antibodies to a defined group of foods. Ordered when: exploring suspected delayed food reactions. Not for: IgG to foods indicates exposure, NOT allergy. Major allergy bodies do not support IgG food testing for diagnosing intolerance. If the question is true food allergy, that is IgE testing.' where sku = 'FFPII' and description is null;

update public.tests set description = 'Measures IgE to alpha-gal, the sugar behind tick-associated red meat allergy. Ordered when: delayed reactions — typically three to six hours — after eating red meat, often following a tick bite. Not for: the broader Alpha-Gal Mammalian Meat Allergy Profile (APGAL) covers this plus beef, pork, lamb and milk, and is usually the better order.' where sku = 'ALGAL' and description is null;

update public.tests set description = 'Measures IgE antibodies to pine nut. Ordered when: a suspected pine nut allergy. Not for: sensitisation is not the same as clinical allergy.' where sku = 'PINE' and description is null;

update public.tests set description = 'Measures plasma histamine. Ordered when: investigating suspected mast cell activation, usually alongside tryptase. Not for: plasma histamine has a very short half-life and must be drawn during or immediately after an episode — a routine draw days later is usually uninformative. Tryptase (TRYPT) has a longer window and is the more practical first test.' where sku = 'FHSPL' and description is null;

update public.tests set description = 'Measures IgE antibodies to a panel of allergens common in children aged three to eight. Ordered when: a child in that age range with allergic symptoms and no clear single trigger. Not for: a screen, not a diagnosis — positives need matching to real-world symptoms. A child needs a phlebotomist comfortable with paediatric collection, so flag it at booking.' where sku = 'PAS38' and description is null;

-- Infectious disease
update public.tests set description = 'Measures two-tier antibody testing for tick-borne infection. Ordered when: possible tick exposure with compatible symptoms. Not for: antibodies take weeks to appear, so testing too early gives a false negative. The catalogue also carries the Tick-Borne Panel (TICKS) which is the first-line Mayo product; this is a related two-tier approach.' where sku = 'STICK' and description is null;

update public.tests set description = 'Measures antibodies to Leishmania. Ordered when: fever, weight loss and an enlarged spleen after travel to an endemic region. Not for: antibodies persist after treated infection, so a positive does not establish active disease.' where sku = 'LEIS' and description is null;

update public.tests set description = 'Measures Zika viral RNA. Ordered when: recent travel to an area with Zika transmission plus compatible symptoms, within the short window when the virus is still detectable in blood. Not for: PCR is only useful for roughly the first two weeks; after that it is falsely negative. Pregnancy exposure concerns go to a physician, not to a cart.' where sku = 'VZIKS' and description is null;
