import { computeDiscount } from "@/lib/checkout/discount";
import { computeVisitFees } from "@/lib/checkout/visit-fees";
import { ADDITIONAL_TEST_DISCOUNT_CAD } from "@/lib/checkout/totals";
import { calculateGST } from "@/lib/tax/gst";

export interface QuoteTotals {
  subtotal_cad: number;
  discount_cad: number;
  /** $85 × max(0, lineCount − 1) under the Dec 2026 all-inclusive
   *  model — the first test's price covers the shared FloLabs
   *  collection, extras get it back. Exposed separately from
   *  discount_cad so the QuoteBuilder margin calc can net it out. */
  additional_test_discount_cad: number;
  visit_fee_cad: number;
  /** Pre-tax total. The grand total shown to the customer is
   *  `total_cad + gst_cad`. Custom-line amounts (sum of
   *  quotes.custom_lines[].amount_cad) are already folded into this. */
  total_cad: number;
  /** 5% GST on total_cad. Persisted so tax stays stable if the rate
   *  ever shifts. */
  gst_cad: number;
}

export interface QuoteLineForTotals {
  unit_price_cad: number;
}

export interface ManualDiscount {
  value: number;
  type: "amount" | "percent";
}

/**
 * Resolves an admin-entered additional discount to a flat CAD amount,
 * clamped so the quote total cannot go negative.
 */
export function resolveManualDiscount(
  subtotal: number,
  multiDiscount: number,
  visitFee: number,
  manual: ManualDiscount | null
): number {
  if (!manual || !(manual.value > 0)) return 0;
  const subtotalAfterMulti = Math.max(0, subtotal - multiDiscount);
  const raw =
    manual.type === "percent"
      ? subtotalAfterMulti * (Math.min(100, manual.value) / 100)
      : manual.value;
  const clamped = Math.min(Math.max(0, raw), subtotalAfterMulti + visitFee);
  return Math.round(clamped * 100) / 100;
}

/**
 * Recomputes a quote's monetary fields from its lines + person_count
 * + optional admin-entered additional discount. Returns only the
 * columns that exist on public.quotes so the result can be spread
 * straight into a supabase .update().
 *
 *   - $20 multi-test discount per line when 2+ lines.
 *   - zone-1 visit fee base + per-additional-person add-on.
 *   - manual discount applied AFTER the multi-test discount and folded
 *     into total_cad so total_cad is always the customer-facing number.
 *   - total clamped at $0.
 */
/**
 * A custom line as accepted by the totals calculator. The full
 * CustomQuoteLine carries `description` + `notes` — the calculator
 * cares only about the amount.
 */
export interface CustomLineForTotals {
  amount_cad: number;
}

export function computeQuoteTotals(
  lines: QuoteLineForTotals[],
  personCount: number,
  manualDiscount: ManualDiscount | null = null,
  customLines: CustomLineForTotals[] = [],
  /**
   * Set true ONLY when the recipient is a confirmed repeat client. The
   * server-side Stripe checkout path hard-gates the multi-test
   * discount on `isRepeatClient(account_id)` — a new client accepting
   * a quote will get charged the undiscounted amount regardless of
   * what the quote preview claimed. Defaulting this to false here
   * keeps the admin preview honest: the quoted total matches the
   * amount Stripe will actually bill. QuoteBuilder exposes an opt-in
   * toggle Mike flips on when he knows the recipient has prior
   * paid orders.
   */
  isRepeatClient: boolean = false
): QuoteTotals {
  const subtotal = lines.reduce((s, l) => s + (l.unit_price_cad ?? 0), 0);
  const discount = computeDiscount(lines.length, isRepeatClient).total;
  // All-inclusive pricing (migration 058): tests 2+ get back $85 each
  // so the customer isn't paying for the shared FloLabs collection
  // more than once. Quote preview must agree with the cart-side
  // calculator or the client sees a different total at checkout than
  // the emailed quote promised.
  const additionalTestDiscount =
    Math.max(0, lines.length - 1) * ADDITIONAL_TEST_DISCOUNT_CAD;
  const visitFee = computeVisitFees(Math.max(1, personCount)).total;
  const customLinesTotal = customLines.reduce(
    (s, c) => s + (Number.isFinite(c.amount_cad) ? c.amount_cad : 0),
    0
  );
  const manualCad = resolveManualDiscount(
    subtotal,
    discount + additionalTestDiscount,
    visitFee,
    manualDiscount
  );
  const total = Math.max(
    0,
    subtotal -
      discount -
      additionalTestDiscount +
      visitFee +
      customLinesTotal -
      manualCad
  );
  const gst = calculateGST(total);
  return {
    subtotal_cad: subtotal,
    discount_cad: discount,
    additional_test_discount_cad: additionalTestDiscount,
    visit_fee_cad: visitFee,
    total_cad: total,
    gst_cad: gst,
  };
}

/**
 * Grand total including GST. Use this for any customer-facing "Total"
 * display (UI summary + emailed quote). Never persist this — persist
 * `total_cad` and `gst_cad` separately.
 */
export function grandTotalCad(totals: {
  total_cad: number;
  gst_cad: number | null;
}): number {
  const gst = totals.gst_cad ?? calculateGST(totals.total_cad);
  return Math.round((totals.total_cad + gst) * 100) / 100;
}
