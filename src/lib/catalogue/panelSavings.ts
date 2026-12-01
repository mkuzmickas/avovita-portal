import type { CatalogueTest } from "@/components/catalogue/types";

export interface PanelSavings {
  /** Sum of each component's own retail price. For nested panels, the
   *  nested panel's bundle price (NOT its parts-sum) is used — matches
   *  Mike's Jane Panels treatment where a nested Thyroid Function Panel
   *  enters COVID_PANEL at $499, not at its $839 parts-sum. */
  partsTotal: number;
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

  let partsTotal = 0;
  for (const entry of panel.panel_tests) {
    const comp = componentsBySku.get(entry.code.toUpperCase());
    if (!comp) continue;
    if (comp.price_cad === null) continue;
    partsTotal += comp.price_cad;
  }

  if (partsTotal <= 0) return null;

  const bundlePrice = panel.price_cad;
  const savings = Math.max(0, partsTotal - bundlePrice);
  const savingsPct = partsTotal > 0 ? (savings / partsTotal) * 100 : 0;

  return { partsTotal, bundlePrice, savings, savingsPct };
}
