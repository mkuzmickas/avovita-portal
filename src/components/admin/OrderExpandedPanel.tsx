"use client";

import { useState, useEffect } from "react";
import {
  Loader2,
  ExternalLink,
  AlertTriangle,
  MapPin,
  CreditCard,
  FileText,
  Download,
} from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { calculateGST } from "@/lib/tax/gst";

interface OrderLine {
  id: string;
  line_type: string;
  test_id: string | null;
  supplement_id: string | null;
  resource_id: string | null;
  profile_id: string | null;
  quantity: number;
  unit_price_cad: number;
  /** True when this line is the Vitality Check free single-test
   *  promo. Excluded from the multi-test savings count — a $0 line
   *  doesn't cover any collection cost, so it shouldn't earn the
   *  per-additional-test deduction on something else. */
  is_promo: boolean | null;
  /** Set when line_type='custom' — admin-entered description (also the
   *  customer-facing label, mirrored on Stripe). */
  custom_description: string | null;
  /** Set when line_type='custom' — admin-only internal note. Never
   *  rendered customer-side. */
  custom_notes: string | null;
  test: {
    name: string;
    sku: string | null;
    collection_method: "phlebotomist_draw" | "self_collected_kit" | null;
    mayo_test_ids: string[] | null;
  } | null;
  supplement: { name: string; sku: string | null } | null;
  resource: { title: string } | null;
  profile: { first_name: string; last_name: string } | null;
}

interface VisitGroup {
  id: string;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  province: string | null;
  postal_code: string | null;
  base_fee_cad: number;
  additional_person_count: number;
  additional_fee_cad: number;
  total_fee_cad: number;
}

interface OrderDetails {
  order: {
    id: string;
    subtotal_cad: number | null;
    discount_cad: number | null;
    additional_discount_cad: number | null;
    additional_test_discount_cad: number | null;
    home_visit_fee_cad: number | null;
    tax_cad: number | null;
    total_cad: number | null;
    notes: string | null;
    stripe_payment_intent_id: string | null;
    has_supplements: boolean;
    supplement_fulfillment: string | null;
    supplement_shipping_fee_cad: number;
    created_at: string;
    account: { id: string; email: string | null } | null;
  };
  lines: OrderLine[];
  visit_groups: VisitGroup[];
  stability_disclaimer: {
    shown: boolean;
    acknowledged_at: string | null;
  };
}

// Zone classification by city name
function classifyZone(city: string | null): {
  zone: string;
  expectedFee: number | null;
} {
  if (!city) return { zone: "Unknown", expectedFee: null };
  const c = city.trim().toLowerCase();
  if (c === "calgary") return { zone: "Calgary (Zone 1)", expectedFee: 85 };
  if (
    c === "chestermere" ||
    c === "airdrie" ||
    c === "cochrane" ||
    c === "okotoks"
  )
    return {
      zone: `${city} (Zone 2)`,
      expectedFee: 145,
    };
  return { zone: `${city} — manual review needed`, expectedFee: null };
}

export function OrderExpandedPanel({ orderId }: { orderId: string }) {
  const [data, setData] = useState<OrderDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch(`/api/admin/orders/${orderId}/details`);
        if (!res.ok) throw new Error("Failed to load order details");
        const json = await res.json();
        if (!cancelled) setData(json as OrderDetails);
      } catch (err) {
        if (!cancelled)
          setError(err instanceof Error ? err.message : "Unknown error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2
          className="w-5 h-5 animate-spin"
          style={{ color: "#c4973a" }}
        />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div
        className="flex items-center gap-2 p-4 text-sm"
        style={{ color: "#e05252" }}
      >
        <AlertTriangle className="w-4 h-4" />
        {error ?? "Failed to load order details"}
      </div>
    );
  }

  const { order, lines, visit_groups } = data;
  const visitGroup = visit_groups[0] ?? null;
  const zoneInfo = classifyZone(visitGroup?.city ?? null);

  // Discrepancy check
  const homeVisitFee = order.home_visit_fee_cad ?? 0;
  const hasDiscrepancy =
    zoneInfo.expectedFee !== null &&
    homeVisitFee > 0 &&
    Math.abs(homeVisitFee - zoneInfo.expectedFee) > 0.01;

  // Line totals. If order_lines came back empty AND the invoice-line
  // fallback in /details also returned nothing, fall back to the
  // persisted orders.subtotal_cad so the GST derivation and Total
  // row don't attribute the whole payment to tax.
  const linesRawSubtotal = lines.reduce(
    (s, l) => s + l.unit_price_cad * l.quantity,
    0,
  );
  const linesSubtotal =
    linesRawSubtotal > 0
      ? linesRawSubtotal
      : (order.subtotal_cad ?? 0);
  const discount = order.discount_cad ?? 0;
  // Dec 2026 all-inclusive $85-per-additional-test saving. Persisted
  // on orders.additional_test_discount_cad (migration 061). Legacy
  // orders predate the column and read as 0, which keeps their
  // Fees & Adjustments layout identical to before.
  const additionalTestDiscount = order.additional_test_discount_cad ?? 0;
  // Quote/promo additional discount, applied as a Stripe amount_off
  // coupon at checkout time. Migration 027 introduced the column;
  // pre-fix orders have 0 here.
  const additionalDiscount = order.additional_discount_cad ?? 0;
  const suppShipping = order.supplement_shipping_fee_cad ?? 0;

  // Self-collected kit service fee. Stripe collects it (it's a separate
  // line on the Checkout Session) but the orders table has no column
  // for it — so we recompute from the same rules the cart uses, based
  // on the tests' collection_method:
  //   • zero kit tests → $0 (no row)
  //   • kit only       → $60 (two-way courier)
  //   • kit + phleb    → $30 (pickup only; phlebotomist drops the kit)
  // Without this, the subtotal-vs-total gap silently inflates the
  // derived GST row (e.g. $60 kit fee was being lumped into GST).
  const testLines = lines.filter((l) => l.line_type === "test" && l.test);
  const hasKitTests = testLines.some(
    (l) => l.test?.collection_method === "self_collected_kit",
  );
  const hasPhlebTests = testLines.some(
    (l) =>
      l.test?.collection_method === "phlebotomist_draw" ||
      !l.test?.collection_method,
  );
  const kitServiceFee = hasKitTests ? (hasPhlebTests ? 30 : 60) : 0;
  const kitServiceLabel = hasPhlebTests
    ? "Kit pickup (phlebotomist)"
    : "Kit delivery & pickup";

  const subtotalBeforeTax =
    linesSubtotal -
    discount -
    additionalTestDiscount -
    additionalDiscount +
    homeVisitFee +
    suppShipping +
    kitServiceFee;
  // GST resolution, in order of trust:
  //   1. `orders.tax_cad` when it's > 0 — populated by the webhook
  //      from Stripe's authoritative total_details.amount_tax.
  //   2. `total_cad - subtotalBeforeTax` when total is set but tax
  //      wasn't persisted (Stripe charged the right amount; the webhook
  //      stored `tax_cad: 0` before the persistence fix). This rescues
  //      every existing legacy/AVOVITA-TEST order without a backfill.
  //   3. 5% of the subtotal as a last-resort estimate for orders that
  //      have neither total nor tax recorded (very old or stuck rows).
  // `??` alone wouldn't work — DB stores 0, not null, so we have to
  // gate on > 0.
  const persistedTax =
    order.tax_cad != null && order.tax_cad > 0 ? order.tax_cad : null;
  const derivedTax =
    order.total_cad != null && order.total_cad > 0
      ? Math.max(0, order.total_cad - subtotalBeforeTax)
      : null;
  const estimatedGST =
    persistedTax ?? derivedTax ?? calculateGST(subtotalBeforeTax);
  const totalCharged = order.total_cad ?? subtotalBeforeTax + estimatedGST;

  const stripeUrl = order.stripe_payment_intent_id
    ? `https://dashboard.stripe.com/payments/${order.stripe_payment_intent_id}`
    : null;

  const orderIdShort = order.id.slice(0, 8).toUpperCase();

  return (
    <div
      className="px-6 py-5 space-y-5"
      style={{
        backgroundColor: "#0f2614",
        borderLeft: "3px solid #c4973a",
      }}
      role="region"
      aria-label={`Order details for #${orderIdShort}`}
    >
      {/* Top action bar — Invoice PDF download. The OrderDetails shape
          here doesn't carry status, so we gate on total_cad > 0 (which
          catches AVOVITA-TEST $0 internal orders). On the rare pending
          paid order, the API still gates by status and returns 409. */}
      {(order.total_cad ?? 0) > 0 && (
        <div className="flex justify-end">
          <a
            href={`/api/orders/${order.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors"
            style={{
              backgroundColor: "transparent",
              borderColor: "#c4973a",
              color: "#c4973a",
            }}
          >
            <Download className="w-3.5 h-3.5" />
            Download Invoice PDF
          </a>
        </div>
      )}

      {/* Section 6: Discrepancy warning */}
      {hasDiscrepancy && (
        <div
          className="flex items-start gap-3 rounded-lg border p-3"
          style={{
            backgroundColor: "rgba(217, 169, 57, 0.1)",
            borderColor: "#d4a84a",
          }}
        >
          <AlertTriangle
            className="w-5 h-5 shrink-0 mt-0.5"
            style={{ color: "#d4a84a" }}
          />
          <div className="text-sm" style={{ color: "#d4a84a" }}>
            <strong>Zone mismatch:</strong> charged{" "}
            {formatCurrency(homeVisitFee)} but address is in{" "}
            {zoneInfo.zone} (expected{" "}
            {formatCurrency(zoneInfo.expectedFee!)}). Difference:{" "}
            {formatCurrency(homeVisitFee - zoneInfo.expectedFee!)}.
          </div>
        </div>
      )}

      {/* Section 1: Line items */}
      <div>
        <h4
          className="text-xs font-bold uppercase tracking-wider mb-2"
          style={{ color: "#c4973a" }}
        >
          Line Items
        </h4>
        <table className="w-full text-sm">
          <thead>
            <tr style={{ borderBottom: "1px solid #2d6b35" }}>
              {["Item", "Type", "Qty", "Unit Price", "Line Total"].map(
                (h) => (
                  <th
                    key={h}
                    className="px-3 py-2 text-left text-[11px] font-semibold uppercase"
                    style={{ color: "#6ab04c" }}
                  >
                    {h}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const name =
                line.line_type === "test"
                  ? line.test?.name ?? "Unknown test"
                  : line.line_type === "supplement"
                    ? line.supplement?.name ?? "Unknown supplement"
                    : line.line_type === "custom"
                      ? line.custom_description ?? "Custom line"
                      : line.resource?.title ?? "Unknown resource";
              const sku =
                line.line_type === "test"
                  ? line.test?.sku
                  : line.line_type === "supplement"
                    ? line.supplement?.sku
                    : null;
              // Panel SKUs (FATIGUE, MENS_HORMONE_PANEL, THYROID_FUNCTION_PANEL,
              // etc.) are AvoVita bundle codes, not real Mayo SKUs. The Mayo
              // components they decompose into live in tests.mayo_test_ids.
              // Show them under the row so phlebotomists + reviewers can see
              // what Mayo will actually bill against.
              const panelComponents =
                line.line_type === "test" &&
                Array.isArray(line.test?.mayo_test_ids) &&
                line.test!.mayo_test_ids.length > 1
                  ? line.test!.mayo_test_ids
                  : null;
              const lineTotal = line.unit_price_cad * line.quantity;
              const isCredit =
                line.line_type === "custom" && line.unit_price_cad < 0;

              return (
                <tr
                  key={line.id}
                  style={{ borderBottom: "1px solid #1a3d22" }}
                >
                  <td className="px-3 py-2" style={{ color: "#ffffff" }}>
                    <div>
                      {name}
                      {sku && (
                        <span
                          className="ml-2 font-mono text-[10px]"
                          style={{ color: "#6ab04c" }}
                        >
                          {sku}
                        </span>
                      )}
                      {isCredit && (
                        <span
                          className="ml-2 text-[10px] uppercase tracking-wider"
                          style={{ color: "#8dc63f" }}
                        >
                          credit
                        </span>
                      )}
                    </div>
                    {line.line_type === "custom" && line.custom_notes && (
                      <div
                        className="text-[11px] mt-0.5 pl-2 italic"
                        style={{ color: "#c4973a" }}
                        title="Internal note (admin only)"
                      >
                        🔒 {line.custom_notes}
                      </div>
                    )}
                    {panelComponents && (
                      <div
                        className="text-[11px] mt-0.5 pl-2 flex flex-wrap gap-1"
                        title="Mayo test codes billed under this panel"
                      >
                        <span style={{ color: "#c4973a" }}>Includes:</span>
                        {panelComponents.map((code) => (
                          <span
                            key={code}
                            className="font-mono px-1 rounded"
                            style={{
                              color: "#8dc63f",
                              backgroundColor: "#1a3d22",
                            }}
                          >
                            {code}
                          </span>
                        ))}
                      </div>
                    )}
                    {line.profile && (
                      <div
                        className="text-[11px] mt-0.5 pl-2"
                        style={{ color: "#6ab04c" }}
                      >
                        {line.profile.first_name} {line.profile.last_name}
                      </div>
                    )}
                  </td>
                  <td
                    className="px-3 py-2 text-xs capitalize"
                    style={{ color: "#e8d5a3" }}
                  >
                    {line.line_type}
                  </td>
                  <td className="px-3 py-2" style={{ color: "#e8d5a3" }}>
                    {line.quantity}
                  </td>
                  <td className="px-3 py-2" style={{ color: "#e8d5a3" }}>
                    {formatCurrency(line.unit_price_cad)}
                  </td>
                  <td
                    className="px-3 py-2 font-medium"
                    style={{ color: "#ffffff" }}
                  >
                    {formatCurrency(lineTotal)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Section 2: Fees and adjustments */}
      <div>
        <h4
          className="text-xs font-bold uppercase tracking-wider mb-2"
          style={{ color: "#c4973a" }}
        >
          Fees &amp; Adjustments
        </h4>
        <div className="space-y-1 text-sm">
          {homeVisitFee > 0 && (
            <div className="flex justify-between" style={{ color: "#e8d5a3" }}>
              <span>Home visit fee ({zoneInfo.zone})</span>
              <span>{formatCurrency(homeVisitFee)}</span>
            </div>
          )}
          {suppShipping > 0 && (
            <div className="flex justify-between" style={{ color: "#e8d5a3" }}>
              <span>Supplement shipping</span>
              <span>{formatCurrency(suppShipping)}</span>
            </div>
          )}
          {kitServiceFee > 0 && (
            <div className="flex justify-between" style={{ color: "#e8d5a3" }}>
              <span>{kitServiceLabel}</span>
              <span>{formatCurrency(kitServiceFee)}</span>
            </div>
          )}
          {additionalTestDiscount > 0 && (
            <div
              className="flex justify-between font-medium"
              style={{ color: "#8dc63f" }}
            >
              <span>
                Multi-test savings
                {(() => {
                  const paidTests = lines.filter(
                    (l) => l.line_type === "test" && !l.is_promo,
                  ).length;
                  return paidTests >= 2
                    ? ` (${paidTests - 1} × $85 off additional tests)`
                    : "";
                })()}
              </span>
              <span>−{formatCurrency(additionalTestDiscount)}</span>
            </div>
          )}
          {discount > 0 && (
            <div
              className="flex justify-between font-medium"
              style={{ color: "#8dc63f" }}
            >
              <span>
                Returning-client credit
                {lines.filter((l) => l.line_type === "test").length >= 2
                  ? ` (${lines.filter((l) => l.line_type === "test").length} tests × $20 off)`
                  : ""}
              </span>
              <span>−{formatCurrency(discount)}</span>
            </div>
          )}
          {additionalDiscount > 0 && (
            <div
              className="flex justify-between font-medium"
              style={{ color: "#8dc63f" }}
            >
              <span>Additional discount (quote / promo)</span>
              <span>−{formatCurrency(additionalDiscount)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Section 3: Totals */}
      <div
        className="rounded-lg border p-4"
        style={{ backgroundColor: "#0a1a0d", borderColor: "#2d6b35" }}
      >
        <div className="space-y-1 text-sm">
          <div className="flex justify-between" style={{ color: "#e8d5a3" }}>
            <span>Subtotal (pre-tax)</span>
            <span>{formatCurrency(subtotalBeforeTax)}</span>
          </div>
          <div className="flex justify-between" style={{ color: "#e8d5a3" }}>
            <span>
              {persistedTax !== null || derivedTax !== null
                ? "GST"
                : "Estimated GST (5%)"}
            </span>
            <span>{formatCurrency(estimatedGST)}</span>
          </div>
          <div
            className="flex justify-between text-base font-bold pt-2 border-t"
            style={{ borderColor: "#2d6b35" }}
          >
            <span style={{ color: "#ffffff" }}>Total Charged</span>
            <span style={{ color: "#c4973a" }}>
              {formatCurrency(totalCharged)}
            </span>
          </div>
        </div>
      </div>

      {/* Section 4: Stripe metadata */}
      {order.stripe_payment_intent_id && (
        <div>
          <h4
            className="text-xs font-bold uppercase tracking-wider mb-2"
            style={{ color: "#c4973a" }}
          >
            <CreditCard
              className="w-3.5 h-3.5 inline mr-1"
              style={{ verticalAlign: "text-bottom" }}
            />
            Payment
          </h4>
          <div className="space-y-1 text-sm" style={{ color: "#e8d5a3" }}>
            <div className="flex items-center gap-2">
              <span>Payment Intent:</span>
              {stripeUrl ? (
                <a
                  href={stripeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-xs flex items-center gap-1"
                  style={{ color: "#93c5fd" }}
                >
                  {order.stripe_payment_intent_id}
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span className="font-mono text-xs">
                  {order.stripe_payment_intent_id}
                </span>
              )}
            </div>
            <div>
              Charged:{" "}
              {new Date(order.created_at).toLocaleString("en-CA", {
                timeZone: "America/Edmonton",
                dateStyle: "medium",
                timeStyle: "short",
              })}{" "}
              MT
            </div>
            <div>Currency: CAD</div>
          </div>
        </div>
      )}

      {/* Section 5: Collection details */}
      {visitGroup && (
        <div>
          <h4
            className="text-xs font-bold uppercase tracking-wider mb-2"
            style={{ color: "#c4973a" }}
          >
            <MapPin
              className="w-3.5 h-3.5 inline mr-1"
              style={{ verticalAlign: "text-bottom" }}
            />
            Collection
          </h4>
          <div className="text-sm" style={{ color: "#e8d5a3" }}>
            <p style={{ color: "#ffffff" }}>
              {visitGroup.address_line1}
            </p>
            {visitGroup.address_line2 && <p>{visitGroup.address_line2}</p>}
            <p>
              {visitGroup.city}, {visitGroup.province}{" "}
              {visitGroup.postal_code}
            </p>
            <p className="mt-1 text-xs" style={{ color: "#6ab04c" }}>
              Zone: {zoneInfo.zone}
            </p>
          </div>
          {order.notes && (
            <div className="mt-2">
              <p className="text-xs" style={{ color: "#6ab04c" }}>
                <FileText className="w-3 h-3 inline mr-1" />
                Notes: {order.notes}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Stability disclaimer status */}
      {data.stability_disclaimer.shown && (
        <div
          className="flex items-center gap-2 text-xs rounded-lg border p-3"
          style={{
            backgroundColor: "rgba(217, 169, 57, 0.08)",
            borderColor: "#d4a84a",
            color: "#d4a84a",
          }}
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            Stability disclaimer shown — acknowledged{" "}
            {data.stability_disclaimer.acknowledged_at
              ? new Date(
                  data.stability_disclaimer.acknowledged_at,
                ).toLocaleString("en-CA", {
                  timeZone: "America/Edmonton",
                  dateStyle: "medium",
                  timeStyle: "short",
                })
              : ""}
          </span>
        </div>
      )}

      {/* Section 7: Footer actions */}
      <div className="flex items-center gap-3 pt-2">
        {stripeUrl && (
          <a
            href={stripeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border"
            style={{
              color: "#c4973a",
              borderColor: "#2d6b35",
              backgroundColor: "transparent",
            }}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            View in Stripe
          </a>
        )}
      </div>
    </div>
  );
}
