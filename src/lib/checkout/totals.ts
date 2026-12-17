import { computeDiscount } from "./discount";
import { GST_RATE, calculateGST } from "@/lib/tax/gst";

/**
 * Per-additional-test discount (Dec 2026 all-inclusive pricing model).
 * Every active test price in the catalogue was raised by $95 via
 * migration 058 so the first test's price covers the FloLabs $94
 * collection fee (plus $1 margin). Each additional test in the same
 * cart gets this discount back so the customer doesn't pay for
 * collection twice — net captured per additional test is $10 above
 * the pre-migration model. Applies cart-wide (same FloLabs visit =
 * same economics, regardless of which person a test is assigned to).
 * Does NOT apply to the Vitality Check free line, because paidTestLines
 * already filters that out upstream.
 */
export const ADDITIONAL_TEST_DISCOUNT_CAD = 85;

/**
 * @deprecated Use `GST_RATE` from `@/lib/tax/gst` directly. Re-exported
 * here as a soft alias during migration to the single source of truth.
 */
export const ESTIMATED_GST_RATE = GST_RATE;

export interface TotalsInput {
  /** Sum of test prices (CAD dollars), one entry per assigned line.
   *  Under the all-inclusive model each entry carries +$95 over the
   *  pre-migration catalogue value — that uplift is what covers the
   *  FloLabs collection cost on the first test. */
  testLinePrices: number[];
  /** Out-of-town / extended-range surcharge in CAD dollars. Was the
   *  base collection fee under the pre-Dec-2026 model; now only the
   *  $49 extended-range line (Chestermere / Airdrie / Cochrane /
   *  Okotoks) rides on this field. Address-dependent so it still
   *  can't be baked into test prices. */
  visitFee: number;
  /** Supplement subtotal in CAD dollars (default 0). */
  supplementSubtotal?: number;
  /** Resource subtotal in CAD dollars (default 0). */
  resourceSubtotal?: number;
  /** Supplement shipping fee in CAD dollars (default 0). */
  supplementShippingFee?: number;
  /** Self-collected kit service fee in CAD dollars (default 0). */
  kitServiceFee?: number;
  /** Additional discount carried from an accepted quote (resolved CAD
   *  dollars). Reduces the pre-tax subtotal. Only Mike's admin quote
   *  flow produces this — the removed customer-facing promo path was
   *  the other one, but we deleted it because nobody used it. */
  quoteDiscount?: number;
  /** Custom-line amounts (CAD dollars) carried from an accepted quote.
   *  Each entry is one line; positives are charges, negatives are
   *  credits. Folded into the pre-tax subtotal so GST recalcs on the
   *  combined total. Stripe gets one line item per entry; the webhook
   *  persists each into order_lines with line_type='custom'. */
  customLineAmounts?: number[];
  /** Repeat-client discount gate. When true, the multi-test $20/line
   *  discount is applied on 2+ test lines. When false (default —
   *  guests, first-time customers), the discount is zero. Server-side
   *  routes re-validate against Supabase; this flag is only how the
   *  caller communicates the decision. */
  isRepeatClient?: boolean;
}

export interface Totals {
  testsSubtotal: number;
  multiTestDiscount: number;
  /** $85 × (testCount − 1) under the all-inclusive model, otherwise 0.
   *  Cart-wide: counts every paid test line regardless of person
   *  assignment, because one FloLabs collection serves everyone at
   *  the same appointment. */
  additionalTestDiscount: number;
  subtotalAfterDiscount: number;
  visitFee: number;
  /** Sum of custom-line amounts (positive = charge, negative = credit).
   *  Echoed back so the UI can render a single "Custom charges" rollup
   *  if it wants; per-line rendering walks the input list directly. */
  customLinesTotal: number;
  /** Additional discount from an accepted quote. 0 when not a quote
   *  acceptance flow. */
  quoteDiscount: number;
  /** Pre-tax subtotal (post-discount). */
  subtotalBeforeTax: number;
  /** Estimated GST at Alberta rate — display only. Stripe Tax is authoritative. */
  estimatedGST: number;
  /** Estimated grand total including GST. */
  grandTotal: number;
}

/**
 * Single source of truth for every monetary number shown to the user
 * during checkout. Both the Step 4 review pane and the right-rail
 * order summary call this with the same inputs so they cannot drift
 * out of sync. All values returned are in CAD dollars.
 *
 * estimatedGST is a display estimate (5% Alberta rate). Stripe Tax
 * (automatic) computes the actual tax on the Stripe checkout page.
 */
export function calculateTotals({
  testLinePrices,
  visitFee,
  supplementSubtotal = 0,
  resourceSubtotal = 0,
  supplementShippingFee = 0,
  kitServiceFee = 0,
  quoteDiscount = 0,
  customLineAmounts = [],
  isRepeatClient = false,
}: TotalsInput): Totals {
  const testsSubtotal = testLinePrices.reduce((s, p) => s + p, 0);
  const multiTestDiscount = computeDiscount(
    testLinePrices.length,
    isRepeatClient,
  ).total;
  // All-inclusive model: each test beyond the first gets $85 back so
  // the customer doesn't pay for collection twice. Cart-wide tally —
  // one appointment, one FloLabs charge, same math regardless of
  // which person a line is assigned to. Stacks with the repeat-client
  // multi-test discount for logged-in returning customers.
  const additionalTestDiscount =
    Math.max(0, testLinePrices.length - 1) * ADDITIONAL_TEST_DISCOUNT_CAD;
  const subtotalAfterDiscount = Math.max(
    0,
    testsSubtotal - multiTestDiscount - additionalTestDiscount,
  );

  const customLinesTotal = customLineAmounts.reduce(
    (s, a) => s + (Number.isFinite(a) ? a : 0),
    0
  );

  const preDiscountTotal =
    subtotalAfterDiscount +
    visitFee +
    supplementSubtotal +
    resourceSubtotal +
    supplementShippingFee +
    kitServiceFee +
    customLinesTotal;

  // Quote discount is applied last. Clamps against the running total
  // so subtotalBeforeTax can't go negative even if the quote's
  // additional discount was set larger than the cart value.
  const clampedQuoteDiscount = Math.max(
    0,
    Math.min(quoteDiscount, preDiscountTotal)
  );
  const subtotalBeforeTax = Math.max(
    0,
    preDiscountTotal - clampedQuoteDiscount,
  );
  const estimatedGST = calculateGST(subtotalBeforeTax);
  const grandTotal = subtotalBeforeTax + estimatedGST;

  return {
    testsSubtotal,
    multiTestDiscount,
    additionalTestDiscount,
    subtotalAfterDiscount,
    visitFee,
    customLinesTotal: Math.round(customLinesTotal * 100) / 100,
    quoteDiscount: clampedQuoteDiscount,
    subtotalBeforeTax,
    estimatedGST,
    grandTotal,
  };
}
