import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { computeDiscount } from "@/lib/checkout/discount";
import { ADDITIONAL_TEST_DISCOUNT_CAD } from "@/lib/checkout/totals";
import { isRepeatClient } from "@/lib/checkout/repeatClientEligibility";
import { resolveManualDiscount } from "@/lib/quotes/totals";
import { getGstTaxRate } from "@/lib/stripe/getGstTaxRate";
import {
  VITALITY_CHECK_ENABLED,
  VITALITY_CHECK_MIN_PAID_TESTS,
  VITALITY_CHECK_SKUS,
} from "@/lib/promo/vitalityCheck";
import type { CheckoutPayload } from "@/lib/checkout/types";

/**
 * Multi-person checkout API. Accepts a CheckoutPayload built by the
 * client wizard, validates the test prices server-side against the
 * `tests` table (so the client can't tamper with them), creates a
 * Stripe Checkout Session with one line item per (test × person) pair
 * + one for the visit fee, and stuffs the full reconstruction data
 * into Stripe metadata for the webhook to materialise after payment.
 *
 * Stripe metadata constraints:
 *   - max 50 keys
 *   - each value max 500 characters
 * We split large JSON blobs across numbered chunks (`chunk_0`, `chunk_1`...)
 * and the webhook reassembles them.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as CheckoutPayload;

    // ─── Basic validation ──────────────────────────────────────────
    if (!body.persons || body.persons.length === 0) {
      return NextResponse.json(
        { error: "At least one person is required" },
        { status: 400 }
      );
    }
    if (!body.assignments || body.assignments.length === 0) {
      return NextResponse.json(
        { error: "No tests assigned" },
        { status: 400 }
      );
    }
    if (!body.collection_address?.postal_code) {
      return NextResponse.json(
        { error: "Postal code is required" },
        { status: 400 }
      );
    }

    // Verify every person has at least one test
    const personIndices = new Set(body.persons.map((p) => p.index));
    const assignedPersonIndices = new Set(
      body.assignments.map((a) => a.assigned_to_person)
    );
    for (const idx of personIndices) {
      if (!assignedPersonIndices.has(idx)) {
        return NextResponse.json(
          { error: `Person ${idx + 1} has no tests assigned` },
          { status: 400 }
        );
      }
    }

    // Verify per-person setup. Full patient identity — name (first +
    // last), DOB, biological sex — is required pre-payment so
    // post-payment is just password + waiver + booking. Nothing to
    // hang on, no separate profile-completion step, all downstream
    // surfaces (Mayo requisition, admin SMS, confirmation email) have
    // full data at webhook time. Phase 2 tried to split this and it
    // was a net loss.
    for (const p of body.persons) {
      if (!p.first_name?.trim() || !p.last_name?.trim()) {
        return NextResponse.json(
          { error: `Person ${p.index + 1} is missing their name` },
          { status: 400 }
        );
      }
      if (!p.date_of_birth?.trim() || !p.biological_sex) {
        return NextResponse.json(
          { error: `Person ${p.index + 1} is missing date of birth or biological sex` },
          { status: 400 }
        );
      }
      // Relationship for additional persons is NOT collected pre-pay
      // anymore — the Aug 2026 flow moved per-person account routing
      // (which is where relationship actually matters) into the
      // post-payment onboarding step. patient_profiles.relationship
      // is nullable; materialise.ts stamps whatever is there, and the
      // onboarding step fills it in later.
    }

    // ─── Resolve tests server-side and verify prices ──────────────
    const supabase = await createClient();

    const testIds = [
      ...new Set(body.assignments.map((a) => a.test_id)),
    ];

    const { data: testsRaw, error: testsErr } = await supabase
      .from("tests")
      .select("id, name, sku, price_cad, lab:labs(name)")
      .in("id", testIds)
      .eq("active", true);

    if (testsErr || !testsRaw) {
      return NextResponse.json(
        { error: "Failed to load tests" },
        { status: 500 }
      );
    }

    type TestRow = {
      id: string;
      name: string;
      sku: string | null;
      price_cad: number;
      lab: { name: string } | { name: string }[] | null;
    };
    const tests = testsRaw as unknown as TestRow[];
    const testMap = new Map<
      string,
      {
        id: string;
        name: string;
        sku: string | null;
        price_cad: number;
        lab_name: string;
      }
    >();
    for (const t of tests) {
      const lab = Array.isArray(t.lab) ? t.lab[0] : t.lab;
      testMap.set(t.id, {
        id: t.id,
        name: t.name,
        sku: t.sku,
        price_cad: Number(t.price_cad),
        lab_name: lab?.name ?? "",
      });
    }

    // Reject any unknown / inactive tests
    for (const a of body.assignments) {
      if (!testMap.has(a.test_id)) {
        return NextResponse.json(
          { error: `Test ${a.test_id} is not available` },
          { status: 400 }
        );
      }
    }

    // ─── Vitality Check promo validation (server authoritative) ────
    // The client flags a free-promo assignment with promo_vitality=true.
    // Server strips the flag unless ALL of these hold:
    //   • Promo is enabled globally (env gate).
    //   • SKU is one of the configured giveaway options.
    //   • Cart has VITALITY_CHECK_MIN_PAID_TESTS paid test lines (the
    //     promo line itself doesn't count).
    //   • All paid tests + the promo line target the same
    //     assigned_to_person (single-person rule).
    // A failure strips the flag so Stripe charges full price — never
    // 400, so a spoofed flag can't nuke the whole checkout.
    const promoAssignments = body.assignments.filter(
      (a) => a.promo_vitality === true,
    );
    const paidAssignments = body.assignments.filter(
      (a) => a.promo_vitality !== true,
    );
    const validPromoAssignmentIds = new Set<string>();
    if (VITALITY_CHECK_ENABLED && promoAssignments.length > 0) {
      const paidPersons = new Set(
        paidAssignments.map((a) => a.assigned_to_person),
      );
      const samePerson = paidPersons.size <= 1;
      const hasMinPaid = paidAssignments.length >= VITALITY_CHECK_MIN_PAID_TESTS;
      for (const pa of promoAssignments) {
        const test = testMap.get(pa.test_id);
        if (!test || !test.sku || !VITALITY_CHECK_SKUS.has(test.sku)) continue;
        if (!hasMinPaid) continue;
        if (!samePerson) continue;
        // Only the FIRST qualifying promo assignment is honoured — one
        // free Vitality Check per order regardless of what the client
        // sent.
        if (validPromoAssignmentIds.size === 0) {
          validPromoAssignmentIds.add(pa.test_id + ":" + pa.assigned_to_person);
        }
      }
    }
    // Flip any disallowed promo assignments back to normal paid lines
    // (server-authoritative: we never silently drop them, we just bill
    // them at sticker price). This way the UI couldn't game a free
    // extra test by setting promo_vitality=true on something not on
    // the whitelist.
    for (const a of body.assignments) {
      if (a.promo_vitality !== true) continue;
      const key = a.test_id + ":" + a.assigned_to_person;
      if (!validPromoAssignmentIds.has(key)) a.promo_vitality = false;
    }

    // ─── Compute discount (recomputed server-side — never trust client) ──
    // Multi-test discount: $20 off each order line when there are 2+ lines,
    // GATED on repeat-client eligibility. Guests + first-time accounts
    // (no prior paid orders) see catalogue price parity; repeat clients
    // get the reward. Eligibility is recomputed here from Supabase so the
    // client can't spoof it — the RepeatClient context on the front end
    // is display-only.
    //
    // Quote acceptances are an OR-branch: an admin-generated quote has
    // already priced in the multi-test discount (see src/lib/quotes/
    // totals.ts — quotes always apply it), so a first-time customer
    // clicking Accept on a quote must not have that discount silently
    // stripped at checkout time. `body.quote_number` being non-empty is
    // the reliable signal; the quote row is validated for status +
    // expiry further down before the manual-discount coupon is applied.
    //
    // Stripe Checkout Sessions do NOT support negative line items and we
    // were told not to use coupons or promotion codes, so the discount is
    // applied by reducing each test line's unit_amount at line-item
    // creation time. The test's product_data.description is annotated so
    // the discount is visible on Stripe's native checkout and receipt
    // pages, and our own branded confirmation email + portal UI show the
    // full breakdown with a dedicated "Multi-test discount" line.
    const acceptingQuote =
      typeof body.quote_number === "string" &&
      body.quote_number.trim().length > 0;
    const eligibleForMultiTest =
      acceptingQuote ||
      (await isRepeatClient(
        createServiceRoleClient(),
        body.account_user_id,
      ));
    // Multi-test discount gate uses PAID lines only — the free Vitality
    // Check promo never counts (it's priced at $0 and shouldn't push a
    // 2-paid-test cart into a 3-line discount bracket).
    const discount = computeDiscount(
      paidAssignments.length,
      eligibleForMultiTest,
    );

    // All-inclusive pricing (Dec 2026 — migration 058): every test
    // price carries +$95 to cover the FloLabs collection on the first
    // test. Each additional paid test gets back $85 so the customer
    // doesn't pay for collection twice. Cart-wide — treats every paid
    // line equally regardless of which person it's assigned to.
    // Excludes Vitality Check free lines since paidAssignments
    // already filtered them out.
    const additionalTestDiscount =
      Math.max(0, paidAssignments.length - 1) * ADDITIONAL_TEST_DISCOUNT_CAD;

    // ─── Build Stripe line items ──────────────────────────────────
    type StripeLineItem = {
      price_data: {
        currency: string;
        product_data: { name: string; description?: string };
        unit_amount: number;
      };
      quantity: number;
    };
    const lineItems: StripeLineItem[] = [];

    let serverSubtotal = 0;
    let appliedDiscountTotal = 0;

    for (const assignment of body.assignments) {
      const test = testMap.get(assignment.test_id)!;
      const person = body.persons[assignment.assigned_to_person];
      const personName = person
        ? `${person.first_name} ${person.last_name}`.trim() ||
          `Person ${assignment.assigned_to_person + 1}`
        : "Patient";

      // Free Vitality Check promo line: Stripe still receives the
      // product (so receipt + metadata show the test name), but
      // unit_amount is 0 and the description explicitly calls it out
      // as the freebie. Promo line is excluded from both the subtotal
      // AND the multi-test discount calculation above.
      if (assignment.promo_vitality === true) {
        lineItems.push({
          price_data: {
            currency: "cad",
            product_data: {
              name: `${test.name} — Free Vitality Check`,
              description: `For: ${personName} · normally ${new Intl.NumberFormat(
                "en-CA",
                { style: "currency", currency: "CAD" },
              ).format(test.price_cad)}, included with your order`,
            },
            unit_amount: 0,
          },
          quantity: 1,
        });
        continue;
      }

      // Line items keep their sticker unit price so the Stripe checkout
      // page matches the AvoVita review page line-for-line. The multi-
      // test discount is applied at the bottom as part of the same
      // Stripe amount_off coupon that carries quote + whole-cart-promo
      // adjustments — one line-item at the bottom labelled "AvoVita
      // — Multi-test discount −$X + Quote discount −$Y" is much easier
      // for customers to reconcile against the review page than
      // per-line reductions with tiny italic descriptions.
      lineItems.push({
        price_data: {
          currency: "cad",
          product_data: {
            name: test.name,
            description: `For: ${personName}`,
          },
          unit_amount: Math.round(test.price_cad * 100),
        },
        quantity: 1,
      });

      // Track the per-line reduction on the server so the invoice PDF
      // and OrderExpandedPanel keep rendering "Multi-test discount
      // −$X" as its own row. The value still gets persisted on
      // orders.discount_cad and flows to the coupon amount below.
      const lineReduction = discount.applies
        ? Math.min(discount.per_line, test.price_cad)
        : 0;
      serverSubtotal += test.price_cad;
      appliedDiscountTotal += lineReduction;
    }

    // Zone surcharge — only Zone 2 (extended range: Airdrie, Cochrane,
    // Okotoks, Chestermere) still carries a checkout-time fee ($49)
    // under the all-inclusive model. Zone 1 collections are covered by
    // the +$95 baked into every test price (migration 058). Unserved
    // FSAs reject the request — the client-side gate should have
    // blocked them, but we re-validate here as source of truth.
    const { classifyPostalZone } = await import("@/lib/checkout/visit-fees");
    const zone = classifyPostalZone(body.collection_address?.postal_code);
    if (zone === "unserved") {
      return NextResponse.json(
        {
          error:
            "Sorry, home collection is not currently available in your area. Please contact us at support@avovita.ca to discuss options.",
        },
        { status: 400 }
      );
    }
    const visitFeeBase =
      zone === "zone2"
        ? Number(process.env.NEXT_PUBLIC_EXTENDED_RANGE_SURCHARGE_CAD ?? 49)
        : 0;
    const visitFeeAdditional = 0;
    const additionalCount = Math.max(0, body.persons.length - 1);
    const visitFeeTotal =
      visitFeeBase + additionalCount * visitFeeAdditional;

    // Zone 1 — no checkout line because the collection cost is baked
    // into the test prices. Zone 2 — one line for the $49 surcharge.
    if (visitFeeTotal > 0) {
      const fsa =
        body.collection_address.postal_code
          .toUpperCase()
          .replace(/\s+/g, "")
          .slice(0, 3) || "AB";
      lineItems.push({
        price_data: {
          currency: "cad",
          product_data: {
            name: "Extended-range collection surcharge",
            description: `Outside Calgary proper — ${fsa} area`,
          },
          unit_amount: Math.round(visitFeeTotal * 100),
        },
        quantity: 1,
      });
    }

    const appUrl =
      process.env.NEXT_PUBLIC_APP_URL ?? "https://portal.avovita.ca";

    // ─── Resolve customer email for Stripe ─────────────────────────
    const accountHolder = body.persons.find((p) => p.is_account_holder);
    let customerEmail: string | undefined;
    if (body.account_user_id) {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user?.email) customerEmail = user.email;
    }
    // Caregiver flow: pre-fill Stripe with the rep's email rather than
    // asking them for it again at checkout (the webhook uses the same
    // value to provision their account).
    if (!customerEmail && body.representative?.email) {
      customerEmail = body.representative.email.trim().toLowerCase();
    }
    void accountHolder; // We collect email at success-page time for guests

    // Resolve the org affinity (set by /org/[slug] persistence). Slug
    // → id is done server-side so the client can't forge an arbitrary
    // org_id. If the slug doesn't match an active org, we silently
    // drop it — the order just won't be tagged.
    let resolvedOrgId: string | null = null;
    if (typeof body.org_slug === "string" && body.org_slug.trim()) {
      const { getOrgIdBySlug } = await import("@/lib/org");
      resolvedOrgId = await getOrgIdBySlug(body.org_slug.trim());
    }

    // ─── Handle accepted quote's additional discount ─────────────
    // Server-side lookup pinned to the quote (not the cart) so the
    // customer sees exactly what the email promised — the admin's
    // entered discount, resolved against the quote's snapshotted
    // subtotal / visit fee / multi-test discount.
    //
    // Applied as a Stripe `amount_off` coupon (see the block after the
    // promo check) rather than by mutating per-line unit_amount. The
    // old per-line "eat from top" loop routinely zeroed the first
    // line when the discount was larger than a single line's price
    // (customer receipt showed a $499 test at $0.00). A coupon shows
    // as its own line on the receipt and the invoice PDF, and gets
    // persisted as `orders.additional_discount_cad` for the PDF to
    // display separately from the multi-test discount.
    const quoteNumber: string =
      typeof body.quote_number === "string" ? body.quote_number.trim() : "";
    let quoteDiscountCad = 0;
    if (quoteNumber) {
      const { data: quoteRow } = await createServiceRoleClient()
        .from("quotes")
        .select(
          "status, expires_at, subtotal_cad, discount_cad, visit_fee_cad, manual_discount_value, manual_discount_type"
        )
        .eq("quote_number", quoteNumber)
        .maybeSingle();
      type QuoteRow = {
        status: string;
        expires_at: string | null;
        subtotal_cad: number;
        discount_cad: number;
        visit_fee_cad: number;
        manual_discount_value: number | null;
        manual_discount_type: "amount" | "percent" | null;
      };
      const q = quoteRow as QuoteRow | null;
      const allowedStatus = ["draft", "sent", "accepted"];
      const expired =
        !!q?.expires_at && new Date(q.expires_at) <= new Date();
      if (q && allowedStatus.includes(q.status) && !expired) {
        quoteDiscountCad = resolveManualDiscount(
          Number(q.subtotal_cad),
          Number(q.discount_cad),
          Number(q.visit_fee_cad),
          {
            value: Number(q.manual_discount_value ?? 0),
            type: q.manual_discount_type ?? "amount",
          }
        );
      }
    }

    // ─── Build a single Stripe coupon for every discount ──────────
    // Stripe Checkout accepts at most one coupon per session; we sum
    // multi-test + quote discount into ONE coupon so the checkout
    // page and receipt read as their own labelled line rather than
    // baking reductions into unit_amount and confusing the customer
    // (who compared sticker prices on the review page to reduced
    // prices on Stripe and thought numbers were wrong).
    // Coupons are created dynamically per session (Stripe supports
    // ~10 000 by default; cleanup can come later if we hit the
    // ceiling). Customer-facing promo codes were removed in the
    // Aug-2026 pruning pass — the only "additional discount" left
    // is the admin-entered one from an accepted quote.
    let sessionDiscounts:
      | Array<{ coupon: string }>
      | undefined = undefined;
    const preCouponLineTotalCents = lineItems.reduce(
      (s, li) => s + li.price_data.unit_amount,
      0
    );
    const rawCouponCents =
      Math.round(appliedDiscountTotal * 100) +
      Math.round(additionalTestDiscount * 100) +
      Math.round(quoteDiscountCad * 100);
    const cappedCouponCents = Math.min(rawCouponCents, preCouponLineTotalCents);
    if (cappedCouponCents > 0) {
      // Coupon name has a 40-character ceiling in Stripe's API. Pick
      // the shortest label that still tells the customer what they
      // got, in this order of specificity:
      //   • quote present               → "AvoVita — Quote discount"
      //   • multi-test alone            → "AvoVita — Multi-test discount"
      //   • additional-test alone       → "AvoVita — Cart discount"
      //   • fallback                    → "AvoVita discount"
      // The full breakdown lives on the coupon's metadata for our
      // records / reconciliation.
      let couponName: string;
      if (quoteDiscountCad > 0) {
        couponName = "AvoVita — Quote discount";
      } else if (appliedDiscountTotal > 0) {
        couponName = "AvoVita — Multi-test discount";
      } else if (additionalTestDiscount > 0) {
        couponName = "AvoVita — Cart discount";
      } else {
        couponName = "AvoVita discount";
      }
      const coupon = await stripe.coupons.create({
        amount_off: cappedCouponCents,
        currency: "cad",
        duration: "once",
        name: couponName,
        metadata: {
          avovita_multi_test_discount_cad: appliedDiscountTotal.toFixed(2),
          avovita_additional_test_discount_cad: additionalTestDiscount.toFixed(2),
          avovita_quote_discount_cad: quoteDiscountCad.toFixed(2),
          avovita_quote_number: quoteNumber || "",
        },
      });
      sessionDiscounts = [{ coupon: coupon.id }];
    }
    // Track the quote-only additional discount so the webhook can
    // persist it on orders.additional_discount_cad. Multi-test stays
    // on orders.discount_cad. The invoice PDF renders both rows
    // separately.
    const additionalDiscountCad = quoteDiscountCad;

    // ─── Build metadata payload ───────────────────────────────────
    // Deferred until here so `additional_discount_cad` (computed from
    // the coupon logic above) can ride along in the webhook metadata.
    // We serialise the order data into a single JSON string and split
    // it across numbered metadata keys (each ≤ 500 chars per Stripe).
    const orderPayload = {
      version: 1,
      account_user_id: body.account_user_id,
      collection_address: body.collection_address,
      persons: body.persons.map((p) => ({
        index: p.index,
        is_account_holder: p.is_account_holder,
        first_name: p.first_name.trim(),
        last_name: p.last_name.trim(),
        date_of_birth: p.date_of_birth,
        biological_sex: p.biological_sex,
        relationship: p.relationship,
        phone: p.phone?.trim() || null,
        wants_own_account: p.wants_own_account ?? false,
        own_account_email: p.own_account_email?.trim() || null,
      })),
      assignments: body.assignments.map((a) => ({
        test_id: a.test_id,
        person_index: a.assigned_to_person,
        // Promo line: materialised at $0 unit_price, but keep the
        // retail price here in `retail_price_cad` so the receipt and
        // admin UIs can render the strike-through. Everything else
        // stays at sticker.
        unit_price_cad:
          a.promo_vitality === true
            ? 0
            : testMap.get(a.test_id)!.price_cad,
        promo_vitality: a.promo_vitality === true,
        retail_price_cad: testMap.get(a.test_id)!.price_cad,
      })),
      visit_fees: {
        base: visitFeeBase,
        additional_per_person: visitFeeAdditional,
        additional_count: additionalCount,
        total: visitFeeTotal,
      },
      subtotal: serverSubtotal,
      discount_cad: appliedDiscountTotal,
      additional_discount_cad: additionalDiscountCad,
      additional_test_discount_cad: additionalTestDiscount,
      total:
        serverSubtotal -
        appliedDiscountTotal -
        additionalDiscountCad -
        additionalTestDiscount +
        visitFeeTotal,
      org_id: resolvedOrgId,
      src:
        typeof body.src === "string" && body.src.trim().length > 0
          ? body.src.trim().slice(0, 32)
          : null,
      representative: body.representative
        ? {
            first_name: body.representative.first_name.trim(),
            last_name: body.representative.last_name.trim(),
            email: body.representative.email.trim().toLowerCase(),
            phone: body.representative.phone.trim(),
            relationship: body.representative.relationship,
            poa_confirmed: !!body.representative.poa_confirmed,
          }
        : null,
      // Vitality Check outcome passed through to materialise so
      // orders.vitality_check_outcome records whether the picker fired
      // + what the customer did. Server defaults to 'not_offered' if
      // the client didn't send it (quote-accept redirects, old session
      // state, mixed cart path, etc.). Any client-supplied value
      // outside the whitelist is coerced to 'not_offered' — spoofing
      // 'claimed' here can't unlock a freebie because the real promo
      // line validation already ran against the paid-cart gate.
      vitality_check_outcome:
        body.vitality_check_outcome === "claimed" ||
        body.vitality_check_outcome === "dismissed"
          ? body.vitality_check_outcome
          : "not_offered",
    };

    const fullJson = JSON.stringify(orderPayload);
    const CHUNK_SIZE = 480; // Stripe metadata value limit is 500
    const chunks: string[] = [];
    for (let i = 0; i < fullJson.length; i += CHUNK_SIZE) {
      chunks.push(fullJson.slice(i, i + CHUNK_SIZE));
    }

    const metadata: Record<string, string> = {
      version: "1",
      chunk_count: chunks.length.toString(),
      account_user_id: body.account_user_id ?? "",
    };
    chunks.forEach((c, i) => {
      metadata[`chunk_${i}`] = c;
    });

    // Fixed 5% GST via a Stripe TaxRate applied as default_tax_rates
    // on every line item. AvoVita is Alberta-based and charges 5% GST
    // regardless of the customer's billing address (Alberta has no
    // PST). Using automatic_tax: true made Stripe ask for a billing
    // address to compute the rate; default_tax_rates makes it fixed
    // and skips the address prompt entirely.
    const gstRateId = await getGstTaxRate();
    const lineItemsWithTax = lineItems.map((li) => ({
      ...li,
      tax_rates: [gstRateId],
    }));
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      currency: "cad",
      line_items: lineItemsWithTax,
      success_url: `${appUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/checkout`,
      customer_email: customerEmail,
      metadata,
      discounts: sessionDiscounts,
      payment_intent_data: {
        metadata: {
          version: "1",
          account_user_id: body.account_user_id ?? "",
        },
      },
    });

    return NextResponse.json({ url: session.url, session_id: session.id });
  } catch (error) {
    console.error("[stripe-checkout] error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create checkout session",
      },
      { status: 500 }
    );
  }
}
