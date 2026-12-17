/**
 * Wholesale cost AvoVita pays FloLabs per in-home collection
 * appointment, shared across every phlebotomist_draw test in that
 * appointment. Dec 2026: $94 (FloLabs raised their rate from $85).
 *
 * The all-inclusive catalogue uplift (+$95 per test, via migration
 * 058) was sized to cover this cost on single-test orders plus $1
 * of margin. See src/lib/checkout/totals.ts for the cart-side
 * $85/additional-test discount that spreads that cost.
 *
 * Used by admin margin displays (TestsManager pricing chip, CSV
 * export) so the margin number reflects true single-test COGS
 * rather than just the Mayo lab cost.
 *
 * Does NOT apply to self_collected_kit tests — those have no
 * phlebotomist visit, so their margin stays at `price − lab_cost`.
 */
export const FLOLABS_COLLECTION_COST_CAD = 94;

/**
 * Per-test effective cost for admin margin displays — folds the
 * FloLabs collection in for phlebotomist tests, leaves kit tests
 * at their lab cost. Returns null when the lab cost isn't on file.
 *
 * This is the SINGLE-TEST worst-case cost. In a multi-test cart
 * the FloLabs cost is shared across lines, so the real per-test
 * margin rises toward `price − lab_cost` as the cart grows. Showing
 * worst-case on the admin page keeps the pricing decision honest.
 */
export function effectiveCostCad(
  labCost: number | null,
  collectionMethod: "phlebotomist_draw" | "self_collected_kit" | null,
): number | null {
  if (labCost == null) return null;
  if (collectionMethod === "self_collected_kit") return labCost;
  return labCost + FLOLABS_COLLECTION_COST_CAD;
}
