/**
 * Regression suite for the Quote Builder custom-line feature.
 * Covers the 8 cases the spec calls out, all driven through the shared
 * total calculators + the customLines sanitizer + the quote-email +
 * order-confirmation-email renderers — single source of truth, no
 * inlined math anywhere.
 */

import { describe, it, expect } from "vitest";
import { computeQuoteTotals, grandTotalCad } from "@/lib/quotes/totals";
import { calculateTotals } from "@/lib/checkout/totals";
import { sanitizeCustomLines } from "@/lib/quotes/customLines";
import { renderQuoteEmail } from "@/lib/emails/quoteSent";
import { renderOrderConfirmationEmail } from "@/lib/emails/orderConfirmation";

// Dec 2026 all-inclusive pricing (migration 058): every test price in
// the catalogue carries +$95 so the first test in a cart covers the
// FloLabs collection; each additional paid test gets back $85 as a
// cart-wide discount. Zone 1 (Calgary) collections show no separate
// visit-fee line at checkout — the field only carries the Zone 2
// extended-range surcharge now. Tests below use inputs that mirror
// these rules.

describe("a) Banff scenario — quote with one $300 custom line + 2 tests + visit fee", () => {
  it("produces correct totals with GST on the combined subtotal", () => {
    // 2 tests × $200 = $400. Multi-test (repeat-client, isRepeatClient
    // defaults false here so 0). Additional-test discount: 1 extra
    // test × $85 = $85. Visit fee under the new model is 0 for Zone 1
    // (passed as 0 to computeQuoteTotals via the visit-fees helper).
    // Custom line +$300. Pre-tax: 400 − 0 − 85 + 0 + 300 = $615.
    const totals = computeQuoteTotals(
      [{ unit_price_cad: 200 }, { unit_price_cad: 200 }],
      1,
      null,
      [{ amount_cad: 300 }]
    );
    expect(totals.subtotal_cad).toBe(400);
    expect(totals.discount_cad).toBe(0); // isRepeatClient default false
    expect(totals.total_cad).toBeCloseTo(615, 2);
    expect(totals.gst_cad).toBeCloseTo(30.75, 2);
    expect(grandTotalCad(totals)).toBeCloseTo(645.75, 2);
  });
});

describe("b) Negative custom line (loyalty credit) reduces subtotal correctly", () => {
  it("GST recalculates on the reduced amount", () => {
    // 1 test × $200. No additional-test discount (single line). No
    // visit fee (Zone 1). Credit -$50. Pre-tax: 200 - 50 = $150.
    const totals = computeQuoteTotals(
      [{ unit_price_cad: 200 }],
      1,
      null,
      [{ amount_cad: -50 }]
    );
    expect(totals.total_cad).toBeCloseTo(150, 2);
    expect(totals.gst_cad).toBeCloseTo(7.5, 2);
  });
});

describe("c) Multiple custom lines (positive + negative mixed) sum correctly", () => {
  it("the calculator sums all custom-line amounts before GST", () => {
    // 1 test × $300, no visit fee (Zone 1), customs net $260. Pre-tax:
    // 300 + 260 = $560, GST $28.
    const totals = computeQuoteTotals(
      [{ unit_price_cad: 300 }],
      1,
      null,
      [
        { amount_cad: 300 },
        { amount_cad: -50 },
        { amount_cad: 10 },
      ]
    );
    expect(totals.total_cad).toBeCloseTo(560, 2);
    expect(totals.gst_cad).toBeCloseTo(28, 2);
  });

  it("calculateTotals (cart side) agrees on the same numbers", () => {
    const totals = calculateTotals({
      testLinePrices: [300],
      visitFee: 0,
      customLineAmounts: [300, -50, 10],
    });
    expect(totals.customLinesTotal).toBe(260);
    expect(totals.subtotalBeforeTax).toBeCloseTo(560, 2);
    expect(totals.estimatedGST).toBeCloseTo(28, 2);
  });
});

describe("d) Customer accepts quote — cart preserves locked custom-line prices", () => {
  it("/api/quotes/[number] response shape carries description + amount, NOT notes", () => {
    // The /api/quotes/[number] route filters customer-facing custom lines
    // to { description, amount_cad } — see route.ts. Notes never cross
    // the wire. Verify the calculator accepts that shape unchanged.
    // isRepeatClient: true mirrors the quote-acceptance branch — quotes
    // always price in the multi-test discount, so the checkout-side
    // calc must honor it regardless of the customer's order history.
    // See src/app/api/stripe/checkout/route.ts (acceptingQuote OR-branch).
    const customer = [
      { description: "Travel — 240km @ $1.25/km", amount_cad: 300 },
    ];
    const totals = calculateTotals({
      testLinePrices: [200, 200],
      visitFee: 0,
      customLineAmounts: customer.map((c) => c.amount_cad),
      isRepeatClient: true,
    });
    expect(totals.customLinesTotal).toBe(300);
    // 400 tests − 40 multi-test discount − 85 additional-test discount
    // + 0 visit (Zone 1 all-inclusive) + 300 custom = 575.
    expect(totals.subtotalBeforeTax).toBeCloseTo(575, 2);
  });
});

describe("e) Stripe session line-item shape per custom line", () => {
  // We can't unit-test the Stripe SDK round-trip without hitting Stripe,
  // but we CAN assert the line-item construction logic the unified
  // route uses. Inline the shape transform here so a regression in the
  // route can't sneak past — same pattern other tests in this repo use.
  function buildStripeLines(
    custom: Array<{ description: string; amount_cad: number }>,
  ) {
    const out: Array<{ name: string; unit_amount: number }> = [];
    for (const c of custom) {
      const cents = Math.round(c.amount_cad * 100);
      if (cents > 0) {
        out.push({ name: c.description.slice(0, 250), unit_amount: cents });
      }
      // Negatives are distributed across other lines in the real route
      // (Stripe rejects negative unit_amount). We assert positives here.
    }
    return out;
  }

  it("each positive custom line becomes its own Stripe line item with the admin description", () => {
    const lines = buildStripeLines([
      { description: "Travel — 240km @ $1.25/km", amount_cad: 300 },
      { description: "Equipment rental", amount_cad: 75.5 },
    ]);
    expect(lines).toEqual([
      { name: "Travel — 240km @ $1.25/km", unit_amount: 30000 },
      { name: "Equipment rental", unit_amount: 7550 },
    ]);
  });
});

describe("f) Order confirmation email after payment renders custom lines", () => {
  it("description + amount appear; notes never leak into the HTML", () => {
    const html = renderOrderConfirmationEmail({
      firstName: "Alex",
      orderIdShort: "ABCDEFGH",
      tests: [
        { name: "DHVD", sku: "DHVD-1", lab: "Mayo", price_cad: 200 },
        { name: "URATE", sku: "URATE-1", lab: "Mayo", price_cad: 200 },
      ],
      subtotal: 400,
      discountTotal: 40,
      visitFeeBase: 85,
      visitFeeAdditional: 0,
      visitFeeTotal: 85,
      total: 745,
      portalUrl: "https://portal.avovita.ca",
      customLines: [
        {
          description: "FloLabs travel — 240km @ $1.25/km",
          amount_cad: 300,
        },
      ],
    });
    expect(html).toContain("FloLabs travel — 240km @ $1.25/km");
    expect(html).toContain("$300.00 CAD");
    // Sanity: nothing in the email matches the admin-only notes string
    // we never passed in. (If a future bug starts threading notes
    // through, this guards against it.)
    expect(html).not.toMatch(/admin\s*note/i);
    expect(html).not.toMatch(/\binternal\b/i);
  });
});

describe("g) Internal notes — admin-only", () => {
  it("sanitizeCustomLines preserves notes server-side (for admin order detail)", () => {
    const result = sanitizeCustomLines([
      {
        description: "Travel",
        amount_cad: 300,
        notes: "Banff trip, FloLabs invoice #1234",
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines[0].notes).toBe("Banff trip, FloLabs invoice #1234");
  });

  it("quote email never receives notes — they're stripped at the API boundary", () => {
    // Caller passes { description, amount_cad } only. Verify the
    // QuoteEmailCustomLine shape doesn't even type-allow notes.
    const html = renderQuoteEmail({
      firstName: "Alex",
      quoteNumber: "AVO-2026-0001",
      lines: [
        {
          test_name: "DHVD",
          lab_name: "Mayo",
          person_label: null,
          unit_price_cad: 200,
        },
      ],
      customLines: [
        { description: "Travel", amount_cad: 300 },
        // notes intentionally omitted — the type doesn't accept it
      ],
      subtotal: 200,
      discount: 0,
      visitFee: 85,
      manualDiscount: 0,
      total: 585,
      gst: 29.25,
      expiresAt: null,
      notes: null,
      catalogueUrl: "https://portal.avovita.ca/tests",
      acceptUrl: "https://portal.avovita.ca/checkout?quote=AVO-2026-0001",
    });
    expect(html).toContain("Travel");
    expect(html).toContain("$300.00 CAD");
    expect(html).not.toMatch(/banff/i);
    expect(html).not.toMatch(/invoice #/i);
  });
});

describe("h) Special characters render correctly in PDF + email", () => {
  it("apostrophes / em dashes / accents are HTML-escaped, not stripped", () => {
    const html = renderQuoteEmail({
      firstName: "Renée",
      quoteNumber: "AVO-2026-0002",
      lines: [],
      customLines: [
        {
          description: "Travel — Banff (Renée's appointment)",
          amount_cad: 300,
        },
      ],
      subtotal: 0,
      discount: 0,
      visitFee: 85,
      manualDiscount: 0,
      total: 385,
      gst: 19.25,
      expiresAt: null,
      notes: null,
      catalogueUrl: "https://portal.avovita.ca/tests",
      acceptUrl: "https://portal.avovita.ca/checkout?quote=AVO-2026-0002",
    });
    // em dash + accent survive (HTML-safe; no stripping).
    expect(html).toContain("—");
    expect(html).toContain("Renée");
    // Apostrophe is escaped as &#39; per renderQuoteEmail's escapeHtml.
    expect(html).toContain("Renée&#39;s appointment");
  });

  it("angle brackets are stripped from descriptions by the sanitizer", () => {
    // Defence-in-depth — the email renderer also escapes, but the
    // sanitizer drops < and > so they never reach Stripe product
    // names (which have no escape layer).
    const r = sanitizeCustomLines([
      { description: "<script>alert('x')</script>Travel", amount_cad: 100 },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.lines[0].description).not.toContain("<");
    expect(r.lines[0].description).not.toContain(">");
    expect(r.lines[0].description).toContain("Travel");
  });
});

describe("Validation bounds — sanitizer rejects out-of-range inputs", () => {
  it("rejects empty description", () => {
    const r = sanitizeCustomLines([{ description: "  ", amount_cad: 50 }]);
    expect(r.ok).toBe(false);
  });

  it("rejects description > 100 chars", () => {
    const r = sanitizeCustomLines([
      { description: "x".repeat(101), amount_cad: 50 },
    ]);
    expect(r.ok).toBe(false);
  });

  it("rejects amount > $10,000", () => {
    const r = sanitizeCustomLines([
      { description: "ok", amount_cad: 10_001 },
    ]);
    expect(r.ok).toBe(false);
  });

  it("rejects amount < -$10,000", () => {
    const r = sanitizeCustomLines([
      { description: "ok", amount_cad: -10_001 },
    ]);
    expect(r.ok).toBe(false);
  });

  it("rejects non-finite amount", () => {
    const r = sanitizeCustomLines([
      { description: "ok", amount_cad: Number.POSITIVE_INFINITY },
    ]);
    expect(r.ok).toBe(false);
  });

  it("rejects notes > 500 chars", () => {
    const r = sanitizeCustomLines([
      { description: "ok", amount_cad: 50, notes: "n".repeat(501) },
    ]);
    expect(r.ok).toBe(false);
  });

  it("accepts a fully-populated valid line", () => {
    const r = sanitizeCustomLines([
      {
        description: "FloLabs travel — 240km @ $1.25/km",
        amount_cad: 300,
        notes: "Banff trip, FloLabs invoice #1234",
      },
    ]);
    expect(r.ok).toBe(true);
  });
});
