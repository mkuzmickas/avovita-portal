"use client";

import Link from "next/link";
import { ShoppingBag, X, Plus, Minus } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { computeDiscount } from "@/lib/checkout/discount";
import { computeKitServiceFee } from "@/lib/checkout/kit-service-fee";
import { DiscountBanner } from "./DiscountBanner";
import { useCart } from "@/components/cart/CartContext";
import { useRepeatClient } from "@/components/account/RepeatClientContext";
import { cartItemId, cartItemName } from "@/components/catalogue/types";
import type { CartItem } from "@/components/catalogue/types";
import type { VisitFees } from "@/lib/checkout/types";
import { calculateTotals } from "@/lib/checkout/totals";
import {
  VitalityCheckNudgeCard,
  useVitalityNudge,
} from "@/components/cart/VitalityCheckNudgeCard";
import { useRouter } from "next/navigation";

interface CheckoutCartSummaryProps {
  cart: CartItem[];
  /** Null on Step 1 (person count not chosen yet → no visit fee shown). */
  visitFees: VisitFees | null;
  /**
   * Real order line count — `assignments.length` after Step 2, or a
   * safe lower bound of `cart.length` on Step 1.
   */
  lineCount?: number;
  /**
   * Pre-discount subtotal. On Step 1 this defaults to the sum of unique
   * cart items. On steps 2-4 CheckoutClient passes the real subtotal
   * computed from assignments (one billed line per assignment).
   */
  subtotalOverride?: number;
  /** Quote-acceptance flow: admin-entered additional discount, CAD
   *  dollars. 0 / undefined when not a quote acceptance. */
  quoteDiscountCad?: number;
  /** Quote number for the accepted quote (shown beside the discount
   *  line). Optional. */
  acceptedQuoteNumber?: string | null;
}

/**
 * Sticky right-rail order summary. Shows each cart item with its full
 * price, a per-line discount annotation when the multi-test discount
 * applies, and a totals block with subtotal → discount → visit fee →
 * grand total.
 */
export function CheckoutCartSummary({
  cart,
  visitFees,
  lineCount,
  subtotalOverride,
  quoteDiscountCad = 0,
  acceptedQuoteNumber = null,
}: CheckoutCartSummaryProps) {
  const { removeItem, incrementTest, decrementTest } = useCart();
  const repeatClient = useRepeatClient();
  // Paid test lines only — free Vitality Check promo doesn't count
  // toward the discount gate or the "1 test in cart" nudge copy.
  const testCount = cart.filter(
    (i) => i.line_type === "test" && i.promo_vitality !== true,
  ).length;
  const effectiveLineCount = lineCount ?? testCount;
  // Discount eligibility here mirrors the server: repeat client OR
  // customer accepting an admin-generated quote (quotes always price
  // in the multi-test discount, so we must not silently strip it at
  // checkout time). See src/app/api/stripe/checkout/route.ts.
  const discountEligible = repeatClient.eligible || !!acceptedQuoteNumber;
  // For the per-line discount annotation we still need the discount
  // shape (per_line / applies). The authoritative totals come from
  // calculateTotals — same function the Step 4 pane uses.
  const discount = computeDiscount(effectiveLineCount, discountEligible);

  // Build a synthetic test-line price array so calculateTotals receives
  // the same shape regardless of caller. On Step 1 (before the user
  // picks a person count) we fall back to the cart, with one entry per
  // unique cart item (the multi-test discount uses .length). Free
  // Vitality Check promo lines are EXCLUDED — they're displayed with
  // a strike-through retail price but contribute $0 to the subtotal
  // and don't count toward the multi-test discount gate.
  const cartLinePrices = cart.flatMap((item) => {
    if (item.line_type === "test" && item.promo_vitality === true) return [];
    return Array.from({ length: item.quantity }, () => item.price_cad);
  });
  const testLinePrices =
    typeof subtotalOverride === "number" && lineCount
      ? Array.from({ length: lineCount }, (_, i) =>
          // Distribute subtotalOverride across `lineCount` rows for
          // calculation symmetry. When the caller supplies a real
          // assignment-derived subtotal + line count, the sum matches
          // exactly; otherwise this still preserves the per-line shape.
          i === 0 ? subtotalOverride - 0 : 0
        )
      : cartLinePrices;

  // Supplement + resource subtotals — folded into calculateTotals so
  // GST recalcs on the combined pre-tax subtotal.
  const supplementSubtotal = cart
    .filter((i) => i.line_type === "supplement")
    .reduce((s, i) => s + i.price_cad * i.quantity, 0);
  const resourceSubtotal = cart
    .filter((i) => i.line_type === "resource")
    .reduce((s, i) => s + i.price_cad, 0);
  const customCartItems = cart.filter((i) => i.line_type === "custom");
  const customLineAmounts = customCartItems.map((i) => i.price_cad);

  const kitFee = computeKitServiceFee(cart);

  const totals = calculateTotals({
    testLinePrices,
    visitFee: visitFees?.total ?? 0,
    supplementSubtotal,
    resourceSubtotal,
    kitServiceFee: kitFee.amount,
    quoteDiscount: quoteDiscountCad,
    customLineAmounts,
    isRepeatClient: discountEligible,
  });

  const subtotal = totals.testsSubtotal;
  const subtotalAfterDiscount = totals.subtotalAfterDiscount;
  const total = totals.grandTotal;

  const vitality = useVitalityNudge(cart);
  const router = useRouter();

  return (
    <aside
      className="rounded-xl border p-5 sticky top-6"
      style={{ backgroundColor: "#FFFFFF", borderColor: "#E5E2D4" }}
    >
      {vitality.shouldShow && (
        <div className="mb-4">
          <VitalityCheckNudgeCard
            surface="checkout"
            onBrowseTests={() => {
              vitality.onBrowseTests();
              vitality.dismiss();
              router.push("/tests");
            }}
            onDismiss={vitality.dismiss}
          />
        </div>
      )}
      <div className="flex items-center gap-2 mb-4">
        <ShoppingBag className="w-4 h-4" style={{ color: "#C6A04B" }} />
        <h2
          className="font-heading text-lg font-semibold"
          style={{
            color: "#092819",
            fontFamily: '"Cormorant Garamond", Georgia, serif',
          }}
        >
          Order Summary
        </h2>
      </div>

      {cart.length === 0 ? (
        <p className="text-sm" style={{ color: "#4a7a56" }}>
          Your cart is empty.
        </p>
      ) : (
        <>
          {/* Discount banner */}
          {discount.applies && (
            <div className="mb-4">
              <DiscountBanner lineCount={effectiveLineCount} />
            </div>
          )}

          {/* Line items.
              Tests are grouped by test_id so adding a second of the
              same SKU shows as "× 2" instead of a duplicate row — the
              underlying cart still carries one row per copy (each with
              its own instance_id) because reconcileAssignments and
              materialise both key off rows, not quantity. +/- buttons
              drive incrementTest / decrementTest which add or drop a
              row for that test_id.
              Supplements, resources, and custom lines render one per
              row with the X remove button they always had. */}
          <ul className="space-y-3 mb-4">
            {(() => {
              type Row =
                | {
                    kind: "test-group";
                    testId: string;
                    firstRow: CartItem & { line_type: "test" };
                    count: number;
                    ids: string[];
                  }
                | { kind: "single"; item: CartItem; id: string };
              const rows: Row[] = [];
              const groupIdx = new Map<string, number>();
              for (const item of cart) {
                // Free Vitality Check promo line gets its own row — it
                // never merges with a paid same-test group so the UI
                // can render the strike-through / FREE treatment
                // distinctly.
                if (
                  item.line_type === "test" &&
                  item.promo_vitality === true
                ) {
                  rows.push({
                    kind: "single",
                    item,
                    id: cartItemId(item),
                  });
                  continue;
                }
                if (item.line_type === "test") {
                  const key = item.test_id;
                  const existing = groupIdx.get(key);
                  if (existing != null) {
                    const g = rows[existing];
                    if (g.kind === "test-group") {
                      g.count += 1;
                      g.ids.push(cartItemId(item));
                    }
                  } else {
                    groupIdx.set(key, rows.length);
                    rows.push({
                      kind: "test-group",
                      testId: item.test_id,
                      firstRow: item,
                      count: 1,
                      ids: [cartItemId(item)],
                    });
                  }
                } else {
                  rows.push({ kind: "single", item, id: cartItemId(item) });
                }
              }

              return rows.map((row) => {
                if (row.kind === "test-group") {
                  const item = row.firstRow;
                  const name = cartItemName(item);
                  const lineTotal = item.price_cad * row.count;
                  return (
                    <li key={`test:${row.testId}`} className="flex flex-col gap-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <p
                            className="text-sm font-medium leading-snug"
                            style={{ color: "#14301A" }}
                          >
                            {name}
                          </p>
                          <p
                            className="text-xs mt-0.5"
                            style={{ color: "#5A5A5A" }}
                          >
                            {item.lab_name}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <p
                            className="text-sm font-semibold whitespace-nowrap av-nums"
                            style={{ color: "#14301A" }}
                          >
                            {formatCurrency(lineTotal)}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              // Last copy -> remove the row entirely so
                              // the group disappears instead of hanging
                              // around at × 0.
                              row.ids.forEach((id) => removeItem(id));
                            }}
                            className="p-0.5 rounded transition-colors"
                            style={{ color: "#5A5A5A" }}
                            aria-label={`Remove all ${name}`}
                            title="Remove from cart"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {/* Qty stepper — centred under the row so it
                          reads as a secondary control, not a primary
                          action. - decrements, badge shows count, +
                          increments. */}
                      <div
                        className="flex items-center justify-between gap-2 mt-1"
                        style={{
                          borderTop: "1px dashed #E3DED4",
                          paddingTop: 6,
                        }}
                      >
                        <span className="text-[11px]" style={{ color: "#5A5A5A" }}>
                          {formatCurrency(item.price_cad)} each
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => decrementTest(row.testId)}
                            disabled={row.count <= 1}
                            className="flex items-center justify-center w-6 h-6 rounded transition-colors"
                            style={{
                              border: "1px solid #14301A",
                              color: "#14301A",
                              backgroundColor: "transparent",
                              opacity: row.count <= 1 ? 0.35 : 1,
                              cursor: row.count <= 1 ? "not-allowed" : "pointer",
                            }}
                            aria-label={`Decrease ${name} quantity`}
                            title={
                              row.count <= 1
                                ? "Use × to remove entirely"
                                : "Decrease quantity"
                            }
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span
                            className="text-sm font-semibold av-nums"
                            style={{ color: "#14301A", minWidth: 18, textAlign: "center" }}
                          >
                            × {row.count}
                          </span>
                          <button
                            type="button"
                            onClick={() => incrementTest(row.testId)}
                            className="flex items-center justify-center w-6 h-6 rounded transition-colors"
                            style={{
                              backgroundColor: "#14301A",
                              color: "#FFFFFF",
                              border: "1px solid #14301A",
                            }}
                            aria-label={`Increase ${name} quantity`}
                            title="Add another"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      {discount.applies && (
                        <p
                          className="text-[11px] font-medium text-right"
                          style={{ color: "#5A5A5A" }}
                        >
                          −{formatCurrency(discount.per_line * row.count)}{" "}
                          multi-test discount
                        </p>
                      )}
                    </li>
                  );
                }
                // Non-test row — supplements, resources, custom lines
                // AND the Vitality Check promo test (which is routed
                // here via its own kind:"single" push above so it
                // doesn't merge with a paid same-test group).
                const item = row.item;
                const id = row.id;
                const name = cartItemName(item);
                const isPromoTest =
                  item.line_type === "test" &&
                  item.promo_vitality === true;
                const subtitle = isPromoTest
                  ? "FREE Vitality Check"
                  : item.line_type === "supplement"
                    ? "Supplement"
                    : item.line_type === "resource"
                      ? "Resource"
                      : item.line_type === "test"
                        ? "lab_name" in item
                          ? item.lab_name
                          : "Test"
                        : "Custom charge";
                return (
                  <li key={id} className="flex flex-col gap-0.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <p
                          className="text-sm font-medium leading-snug"
                          style={{ color: "#14301A" }}
                        >
                          {name}
                        </p>
                        <p
                          className="text-xs mt-0.5"
                          style={{
                            color: isPromoTest ? "#8A5A17" : "#5A5A5A",
                            fontWeight: isPromoTest ? 700 : undefined,
                            letterSpacing: isPromoTest ? "0.05em" : undefined,
                          }}
                        >
                          {subtitle}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isPromoTest ? (
                          <div className="flex flex-col items-end">
                            <span
                              className="text-xs line-through av-nums"
                              style={{ color: "#8dc63f" }}
                            >
                              {formatCurrency(item.price_cad)}
                            </span>
                            <span
                              className="text-sm font-semibold av-nums"
                              style={{ color: "#8A5A17" }}
                            >
                              FREE
                            </span>
                          </div>
                        ) : (
                          <p
                            className="text-sm font-semibold whitespace-nowrap av-nums"
                            style={{ color: "#14301A" }}
                          >
                            {formatCurrency(item.price_cad)}
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() => removeItem(id)}
                          className="p-0.5 rounded transition-colors"
                          style={{ color: "#5A5A5A" }}
                          aria-label={`Remove ${name}`}
                          title={
                            isPromoTest
                              ? "Give up the free Vitality Check"
                              : "Remove from cart"
                          }
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              });
            })()}
          </ul>

          {/* Totals block */}
          <div
            className="space-y-1.5 pt-3 border-t"
            style={{ borderColor: "#E5E2D4" }}
          >
            <div
              className="flex justify-between text-sm"
              style={{ color: "#154D31" }}
            >
              <span>Tests subtotal</span>
              <span>{formatCurrency(subtotal)}</span>
            </div>

            {discount.applies && (
              <>
                <div
                  className="flex justify-between text-sm font-medium"
                  style={{ color: "#88D45D" }}
                >
                  <span>
                    Repeat-client discount ({discount.line_count} ×{" "}
                    {formatCurrency(discount.per_line)})
                  </span>
                  <span>−{formatCurrency(discount.total)}</span>
                </div>
              </>
            )}

            {/* Additional-test discount — $85 off per paid test beyond
                the first, Dec 2026 all-inclusive model. The first
                test's baked-in collection cost serves every test in
                the cart. */}
            {totals.additionalTestDiscount > 0 && (
              <div
                className="flex justify-between text-sm font-medium"
                style={{ color: "#88D45D" }}
              >
                <span>
                  Multi-test savings ({testCount - 1} ×{" "}
                  {formatCurrency(85)})
                </span>
                <span>−{formatCurrency(totals.additionalTestDiscount)}</span>
              </div>
            )}

            {(discount.applies || totals.additionalTestDiscount > 0) && (
              <div
                className="flex justify-between text-sm"
                style={{ color: "#154D31" }}
              >
                <span>Subtotal after discount</span>
                <span>{formatCurrency(subtotalAfterDiscount)}</span>
              </div>
            )}

            {/* Zone 2 extended-range surcharge only. Zone 1 collections
                are already covered by the baked-in test prices, so no
                row renders for Calgary carts. */}
            {visitFees && visitFees.base_fee > 0 ? (
              <>
                <div
                  className="flex justify-between text-sm"
                  style={{ color: "#154D31" }}
                >
                  <span>Extended-range surcharge</span>
                  <span>{formatCurrency(visitFees.base_fee)}</span>
                </div>
                {testCount === 1 && (
                  <p
                    className="text-xs italic mt-1 pt-1"
                    style={{
                      color: "#2C2C2C",
                      borderTop: "1px dashed #E5E2D4",
                    }}
                  >
                    Add another test and get $85 off — your collection
                    fee is already included in the first test.
                  </p>
                )}
              </>
            ) : testCount === 1 ? (
              <p
                className="text-xs italic pt-1"
                style={{
                  color: "#2C2C2C",
                  borderTop: "1px dashed #E5E2D4",
                }}
              >
                Add another test and get $85 off — your collection fee
                is already included in the first test.
              </p>
            ) : !kitFee.hasKitTests || kitFee.hasPhlebotomistTests ? (
              <p
                className="text-xs italic pt-1"
                style={{ color: "#4a7a56" }}
              >
                Visit fee calculated after you choose how many people are
                included.
              </p>
            ) : null}

            {supplementSubtotal > 0 && (
              <div
                className="flex justify-between text-sm"
                style={{ color: "#154D31" }}
              >
                <span>Supplements</span>
                <span>{formatCurrency(supplementSubtotal)}</span>
              </div>
            )}

            {resourceSubtotal > 0 && (
              <div
                className="flex justify-between text-sm"
                style={{ color: "#154D31" }}
              >
                <span>Resources</span>
                <span>{formatCurrency(resourceSubtotal)}</span>
              </div>
            )}

            {kitFee.amount > 0 && (
              <div
                className="flex justify-between text-sm"
                style={{ color: "#154D31" }}
              >
                <span>Kit service</span>
                <span>{formatCurrency(kitFee.amount)}</span>
              </div>
            )}
            {customCartItems.map((c) => (
              <div
                key={c.custom_id}
                className="flex justify-between text-sm"
                style={{
                  color: c.price_cad < 0 ? "#88D45D" : "#154D31",
                }}
              >
                <span className="truncate pr-2">{c.description}</span>
                <span className="whitespace-nowrap">
                  {c.price_cad < 0
                    ? `−${formatCurrency(Math.abs(c.price_cad))}`
                    : formatCurrency(c.price_cad)}
                </span>
              </div>
            ))}

            {totals.quoteDiscount > 0 && (
              <div
                className="flex justify-between text-sm font-medium pt-2 mt-1 border-t"
                style={{ color: "#88D45D", borderColor: "#E5E2D4" }}
              >
                <span>
                  Additional discount
                  {acceptedQuoteNumber
                    ? ` (quote ${acceptedQuoteNumber})`
                    : ""}
                </span>
                <span>−{formatCurrency(totals.quoteDiscount)}</span>
              </div>
            )}

            {totals.estimatedGST > 0 && (
              <div
                className="flex justify-between text-sm pt-2 mt-1 border-t"
                style={{ color: "#154D31", borderColor: "#E5E2D4" }}
              >
                <span>Est. GST (5%)</span>
                <span>{formatCurrency(totals.estimatedGST)}</span>
              </div>
            )}

            <div
              className="flex justify-between text-base font-semibold pt-2 mt-1 border-t"
              style={{ borderColor: "#E5E2D4" }}
            >
              <span style={{ color: "#092819" }}>Est. Total</span>
              <span style={{ color: "#C6A04B" }}>
                {formatCurrency(total)} CAD
              </span>
            </div>
            <p
              className="text-[10px] text-right mt-1 italic"
              style={{ color: "#5A5A5A" }}
            >
              Tax estimated — final amount confirmed at checkout.
            </p>

            {/* Back-to-catalogue CTA — surfaces the "add another test and
                the collection fee is already covered" nudge above as an
                actionable button. Shown whenever the sidebar has test
                rows (not on kit-only carts, where there's no visit fee
                reframe to lean on). */}
            {testCount >= 1 && (
              <Link
                href="/tests"
                className="flex items-center justify-center gap-2 w-full mt-3 py-2.5 text-xs font-semibold transition-colors"
                style={{
                  border: "1px solid #14301A",
                  color: "#14301A",
                  textTransform: "uppercase",
                  letterSpacing: "0.11em",
                  backgroundColor: "transparent",
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                Add more tests
              </Link>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
