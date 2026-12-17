import type { CatalogueTest } from "@/components/catalogue/types";
import { ADDITIONAL_TEST_DISCOUNT_CAD } from "@/lib/checkout/totals";

export interface PanelSavings {
  /** Honest à-la-carte total — the sum of component retail prices MINUS
   *  the (N-1) × $85 multi-test discount a buyer would actually get
   *  when adding all the components individually under the Dec 2026
   *  all-inclusive model. Nested panels enter at their own bundle price
   *  (matches Jane Panels / Mike's spec: COVID_PANEL's Thyroid line
   *  enters at $499, not at its $839 parts-sum). Using this as the
   *  reference total means the "bought separately" comparison is what
   *  the buyer would really pay, not a bigger inflated number that
   *  doesn't survive someone checking the arithmetic. */
  partsTotal: number;
  /** Raw sum of component retail prices before the multi-test discount
   *  is subtracted. Exposed for display surfaces that want to show it
   *  (e.g. "$2,671 individually, or $1,651 after the $85/extra-test
   *  savings") but NOT what "bought separately" quotes in the honest
   *  math. */
  rawPartsTotal: number;
  /** The panel's bundle price. */
  bundlePrice: number;
  /** partsTotal − bundlePrice. Never negative. */
  savings: number;
  /** savings / partsTotal × 100. Rounded to whole number by callers. */
  savingsPct: number;
}

/**
 * Computes live savings for a panel against its component list.
 *
 * Returns null when:
 *   - the test is not a panel (`panel_tests` is empty / null),
 *   - `componentsBySku` was not threaded through (SSR fallback),
 *   - no components in the panel_tests list could be resolved
 *     against the live catalogue (so partsTotal is 0 and there's
 *     nothing meaningful to show),
 *   - `bundlePrice` is null (quote-only panel).
 *
 * Driven from the live catalogue so a component price change in
 * /admin/tests flows through to every surface that renders the
 * saving — the catalogue listing, the panel detail, anywhere else
 * that calls this helper.
 */
export function getPanelSavings(
  panel: CatalogueTest,
  componentsBySku: Map<string, CatalogueTest> | undefined,
): PanelSavings | null {
  if (!componentsBySku) return null;
  if (!panel.panel_tests || panel.panel_tests.length === 0) return null;
  if (panel.price_cad === null) return null;

  let rawPartsTotal = 0;
  let resolvedCount = 0;
  for (const entry of panel.panel_tests) {
    const comp = componentsBySku.get(entry.code.toUpperCase());
    if (!comp) continue;
    if (comp.price_cad === null) continue;
    rawPartsTotal += comp.price_cad;
    resolvedCount += 1;
  }

  if (rawPartsTotal <= 0) return null;

  // All-inclusive pricing (Dec 2026): a buyer purchasing the same
  // components individually would get $85 off each one beyond the
  // first, because the first test's +$95 uplift covers the shared
  // FloLabs collection fee. Subtracting that from the reference total
  // is what makes "bought separately" the number a real buyer would
  // actually pay — leaving it inflated invites the comparison to be
  // checked and fails the Competition Act ordinary-selling-price
  // scrutiny we explicitly fixed in the Dec refinements. See Mike's
  // "subtract the hypothetical multi-test discount" note.
  const multiTestDiscountOnParts =
    Math.max(0, resolvedCount - 1) * ADDITIONAL_TEST_DISCOUNT_CAD;
  const partsTotal = Math.max(0, rawPartsTotal - multiTestDiscountOnParts);

  const bundlePrice = panel.price_cad;
  const savings = Math.max(0, partsTotal - bundlePrice);
  const savingsPct = partsTotal > 0 ? (savings / partsTotal) * 100 : 0;

  return { partsTotal, rawPartsTotal, bundlePrice, savings, savingsPct };
}
