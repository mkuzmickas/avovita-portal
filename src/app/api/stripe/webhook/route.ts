import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  reassembleMetadata,
  materialiseOrder,
  sendOrderConfirmationEmail,
} from "@/lib/checkout/materialise";
import { createOrFindGuestAccount } from "@/lib/auth/createGuestAccount";
import type { PendingOrderPayload } from "@/lib/checkout/pending-order";
import { fulfillResourcePurchase } from "@/lib/resources/fulfillment";
import { twilioClient, TWILIO_FROM } from "@/lib/twilio";
import { resend } from "@/lib/resend";
import { logNotification } from "@/lib/notifications";
import { buildAdminOrderSmsBody } from "@/lib/sms/adminOrderSms";
import type Stripe from "stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Feature flag for FloLabs requisition emails. Disabled by default —
 * set FLOLABS_NOTIFICATIONS_ENABLED=true in Vercel env vars when
 * ready to go live. Patient confirmation emails and admin SMS
 * notifications fire regardless of this flag.
 */
const FLOLABS_NOTIFICATIONS_ENABLED =
  process.env.FLOLABS_NOTIFICATIONS_ENABLED === "true";

/**
 * Stripe webhook for the multi-person checkout flow.
 *
 * Always returns 200 once the signature is verified — downstream errors
 * are logged but never escalated to Stripe (which would otherwise retry
 * and create duplicate orders).
 *
 * Behaviour:
 *   1. Admin SMS fires IMMEDIATELY on payment confirmation (both guest
 *      and logged-in) using data from the Stripe session itself — no
 *      database order row required.
 *   2. Order row created in Supabase.
 *   3. Logged-in: materialise profiles + order_lines + visit_group,
 *      send patient confirmation email + FloLabs requisition.
 *   4. Guest: stash payload in order.notes — /api/auth/complete-purchase
 *      will finish materialisation + send the confirmation email after
 *      the account is created.
 */
export async function POST(request: NextRequest) {
  const body = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!signature) {
    return NextResponse.json(
      { error: "Missing stripe-signature header" },
      { status: 400 }
    );
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!
    );
  } catch (err) {
    console.error("[stripe-webhook] signature verification failed:", err);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    try {
      await handleCheckoutComplete(session);
    } catch (err) {
      console.error("[stripe-webhook] checkout.session.completed failed:", err);
    }
  }

  if (event.type === "invoice.paid") {
    const stripeInvoice = event.data.object as Stripe.Invoice;
    try {
      await handleInvoicePaid(stripeInvoice);
    } catch (err) {
      console.error("[stripe-webhook] invoice.paid failed:", err);
    }
  }

  if (
    event.type === "invoice.voided" ||
    event.type === "invoice.marked_uncollectible"
  ) {
    const stripeInvoice = event.data.object as Stripe.Invoice;
    try {
      await handleInvoiceVoided(stripeInvoice);
    } catch (err) {
      console.error(`[stripe-webhook] ${event.type} failed:`, err);
    }
  }

  return NextResponse.json({ received: true });
}

// ─── Admin SMS — fires for EVERY paid checkout, guest or logged-in ────

async function sendAdminSms(session: Stripe.Checkout.Session) {
  if (!twilioClient) {
    console.error("[stripe-webhook] Twilio client not initialized — check TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN env vars");
    return;
  }

  const adminPhones = [
    process.env.ADMIN_PHONE_NUMBER,
  ].filter((p): p is string => !!p && p.length > 5);

  if (adminPhones.length === 0) {
    console.log("[stripe-webhook] no ADMIN_PHONE_NUMBER configured, skipping SMS");
    return;
  }

  const service = createServiceRoleClient();

  // Pull assignments + holder name from the session metadata so we
  // can look up SKUs and format the body via the shared builder.
  const payload = session.metadata?.chunk_count
    ? (() => {
        try {
          return reassembleMetadata(session.metadata as Record<string, string>);
        } catch {
          return null;
        }
      })()
    : null;

  const testIds = [
    ...new Set(payload?.assignments?.map((a) => a.test_id) ?? []),
  ];
  const testSkus: string[] = [];
  if (testIds.length > 0) {
    const { data: testsRaw } = await service
      .from("tests")
      .select("id, sku")
      .in("id", testIds);
    const skuById = new Map(
      ((testsRaw ?? []) as Array<{ id: string; sku: string | null }>).map(
        (t) => [t.id, t.sku]
      )
    );
    // Preserve the cart's original order (first cart occurrence wins)
    // and skip tests whose SKU is null so the SMS doesn't show "null".
    const seen = new Set<string>();
    for (const a of payload?.assignments ?? []) {
      if (seen.has(a.test_id)) continue;
      seen.add(a.test_id);
      const sku = skuById.get(a.test_id);
      if (sku) testSkus.push(sku);
    }
  }

  const holder = payload?.persons?.find((per) => per.is_account_holder);
  const emailPrefix = session.customer_email?.split("@")[0] ?? null;
  const smsBody = buildAdminOrderSmsBody({
    orderIdShort: session.id.slice(-8).toUpperCase(),
    totalCad: (session.amount_total ?? 0) / 100,
    testSkus,
    firstName: holder?.first_name ?? null,
    lastName: holder?.last_name ?? null,
    emailPrefix,
  });

  for (const phone of adminPhones) {
    try {
      console.log(`[stripe-webhook] attempting SMS to ${phone}`);
      await twilioClient.messages.create({
        from: TWILIO_FROM,
        to: phone,
        body: smsBody,
      });
      console.log(`[stripe-webhook] SMS success to ${phone}`);
      await logNotification(service, {
        channel: "sms",
        template: "order_notification_admin",
        recipient: phone,
        status: "sent",
      });
    } catch (err) {
      console.error(
        `[stripe-webhook] SMS to ${phone} failed:`,
        JSON.stringify(err)
      );
      await logNotification(service, {
        channel: "sms",
        template: "order_notification_admin",
        recipient: phone,
        status: "failed",
        error_message: String(err),
      });
    }
  }
}

// ─── Admin email to Jenna — fires for EVERY paid checkout ────────────

async function sendAdminNotificationEmail(session: Stripe.Checkout.Session) {
  let patientName = "Unknown";
  let lineItemCount = 0;
  let payload: ReturnType<typeof reassembleMetadata> | null = null;
  try {
    payload = reassembleMetadata(
      session.metadata as Record<string, string>
    );
    const holder = payload?.persons?.find((per) => per.is_account_holder);
    if (holder) patientName = `${holder.first_name} ${holder.last_name}`;
    lineItemCount = payload?.assignments?.length ?? 0;
  } catch { /* ignore */ }

  // Resolve test names + SKUs for the ordered-tests list. Mirrors the
  // SMS lookup pattern so the email and SMS stay in sync; falls back
  // to the plain count row if the lookup fails or returns nothing.
  const testIds = [
    ...new Set(payload?.assignments?.map((a) => a.test_id) ?? []),
  ];
  const testLines: Array<{ name: string; sku: string | null }> = [];
  if (testIds.length > 0) {
    try {
      const service = createServiceRoleClient();
      const { data: testsRaw } = await service
        .from("tests")
        .select("id, name, sku")
        .in("id", testIds);
      const byId = new Map(
        ((testsRaw ?? []) as Array<{ id: string; name: string; sku: string | null }>).map(
          (t) => [t.id, t]
        )
      );
      const seen = new Set<string>();
      for (const a of payload?.assignments ?? []) {
        if (seen.has(a.test_id)) continue;
        seen.add(a.test_id);
        const t = byId.get(a.test_id);
        if (t) testLines.push({ name: t.name, sku: t.sku });
      }
    } catch (err) {
      console.warn(
        "[stripe-webhook] admin email test lookup failed, falling back to count:",
        String(err)
      );
    }
  }

  const testListHtml = testLines.length
    ? `<ul style="margin:0;padding:0 0 0 18px;color:#ffffff;font-size:13px;line-height:1.5;">
         ${testLines
           .map(
             (t) =>
               `<li style="margin:2px 0;">${escapeHtml(t.name)}${t.sku ? ` <span style="color:#8dc63f;font-size:11px;">(${escapeHtml(t.sku)})</span>` : ""}</li>`
           )
           .join("")}
       </ul>`
    : `<span style="color:#ffffff;font-size:14px;font-weight:600;">${lineItemCount}</span>`;

  const amountCad = ((session.amount_total ?? 0) / 100).toFixed(2);

  try {
    console.log("[stripe-webhook] sending admin notification email to jenna@avovita.ca");
    await resend.emails.send({
      from: process.env.RESEND_FROM_ORDERS!,
      to: "jenna@avovita.ca",
      subject: "AvoVita — New Order Received",
      html: `<!DOCTYPE html>
<html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#0a1a0d;border-radius:12px;overflow:hidden;">
  <tr><td style="background:#0f2614;padding:28px 32px;text-align:center;border-bottom:3px solid #c4973a;">
    <h1 style="margin:0;font-size:24px;font-family:Georgia,'Cormorant Garamond',serif;color:#ffffff;">AvoVita <span style="color:#c4973a;">Wellness</span></h1>
    <p style="margin:6px 0 0;font-size:12px;color:#8dc63f;">NEW ORDER NOTIFICATION</p>
  </td></tr>
  <tr><td style="padding:32px;">
    <h2 style="margin:0 0 16px;font-size:22px;font-family:Georgia,serif;color:#ffffff;">New Order Received</h2>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr><td style="padding:8px 0;color:#6ab04c;font-size:13px;border-bottom:1px solid #1a3d22;">Client</td>
          <td style="padding:8px 0;color:#ffffff;font-size:14px;font-weight:600;text-align:right;border-bottom:1px solid #1a3d22;">${escapeHtml(patientName)}</td></tr>
      <tr><td style="padding:8px 0;color:#6ab04c;font-size:13px;border-bottom:1px solid #1a3d22;vertical-align:top;">Tests${testLines.length > 1 ? ` (${testLines.length})` : ""}</td>
          <td style="padding:8px 0;text-align:right;border-bottom:1px solid #1a3d22;vertical-align:top;">${testListHtml}</td></tr>
      <tr><td style="padding:8px 0;color:#6ab04c;font-size:13px;border-bottom:1px solid #1a3d22;">Total</td>
          <td style="padding:8px 0;color:#c4973a;font-size:14px;font-weight:600;text-align:right;border-bottom:1px solid #1a3d22;">$${amountCad} CAD</td></tr>
    </table>
    <div style="text-align:center;">
      <a href="https://portal.avovita.ca/admin/orders" style="display:inline-block;background:#c4973a;color:#0a1a0d;padding:12px 28px;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px;">View in Admin Panel</a>
    </div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`,
    });
    console.log("[stripe-webhook] admin email sent to jenna@avovita.ca");
    await logNotification(createServiceRoleClient(), {
      channel: "email",
      template: "order_notification_admin",
      recipient: "jenna@avovita.ca",
      status: "sent",
    });
  } catch (err) {
    console.error(
      "[stripe-webhook] admin email to jenna@avovita.ca failed:",
      JSON.stringify(err)
    );
    await logNotification(createServiceRoleClient(), {
      channel: "email",
      template: "order_notification_admin",
      recipient: "jenna@avovita.ca",
      status: "failed",
      error_message: String(err),
    });
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ─── Kit inventory — decrement + low-stock alerts ────────────────────

const LOW_STOCK_THRESHOLD = 2;

async function processKitInventory(
  supabase: ReturnType<typeof createServiceRoleClient>,
  payload: NonNullable<ReturnType<typeof reassembleMetadata>>
) {
  // Count purchased quantity per test
  const qtyByTest = new Map<string, number>();
  for (const a of payload.assignments) {
    qtyByTest.set(a.test_id, (qtyByTest.get(a.test_id) ?? 0) + 1);
  }

  const testIds = [...qtyByTest.keys()];
  if (testIds.length === 0) return;

  const { data: testsRaw } = await supabase
    .from("tests")
    .select("id, name, track_inventory, stock_qty, low_stock_threshold")
    .in("id", testIds);

  type TestRow = {
    id: string;
    name: string;
    track_inventory: boolean | null;
    stock_qty: number | null;
    low_stock_threshold: number | null;
  };
  const tests = (testsRaw ?? []) as unknown as TestRow[];

  for (const test of tests) {
    if (!test.track_inventory) continue;
    const purchased = qtyByTest.get(test.id) ?? 0;
    if (purchased === 0) continue;

    const current = test.stock_qty ?? 0;
    const next = Math.max(0, current - purchased);

    const { error: updErr } = await supabase
      .from("tests")
      .update({ stock_qty: next })
      .eq("id", test.id);

    if (updErr) {
      console.error(
        `[stripe-webhook] failed to decrement stock for ${test.name}:`,
        updErr.message
      );
      continue;
    }

    console.log(
      `[stripe-webhook] stock for ${test.name}: ${current} -> ${next}`
    );

    const threshold = test.low_stock_threshold ?? LOW_STOCK_THRESHOLD;
    if (next <= threshold) {
      await sendLowStockAlerts(test.name, next, threshold);
    }
  }
}

async function sendLowStockAlerts(
  testName: string,
  stockQty: number,
  threshold: number
) {
  // SMS to admin
  try {
    const adminPhone = process.env.ADMIN_PHONE_NUMBER;
    if (twilioClient && adminPhone) {
      await twilioClient.messages.create({
        from: TWILIO_FROM,
        to: adminPhone,
        body: `AvoVita — Low kit stock: ${testName} has ${stockQty} remaining. Time to reorder.`,
      });
      console.log(`[stripe-webhook] low-stock SMS sent for ${testName}`);
    }
  } catch (err) {
    console.error(`[stripe-webhook] low-stock SMS failed for ${testName}:`, err);
  }

  // Email to Jenna
  try {
    await resend.emails.send({
      from: process.env.RESEND_FROM_ORDERS!,
      to: "jenna@avovita.ca",
      subject: `Low Kit Stock Alert — ${testName}`,
      html: `<!DOCTYPE html>
<html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;">
  <tr><td style="background:#0f2614;padding:28px 32px;text-align:center;border-bottom:3px solid #c4973a;">
    <h1 style="margin:0;font-size:24px;font-family:Georgia,'Cormorant Garamond',serif;color:#ffffff;">AvoVita <span style="color:#c4973a;">Wellness</span></h1>
    <p style="margin:6px 0 0;font-size:12px;color:#c4973a;">LOW KIT STOCK ALERT</p>
  </td></tr>
  <tr><td style="padding:32px;">
    <h2 style="margin:0 0 16px;font-size:20px;font-family:Georgia,serif;color:#111827;">Time to reorder</h2>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr><td style="padding:8px 0;color:#6b7280;font-size:13px;border-bottom:1px solid #e5e7eb;">Test</td>
          <td style="padding:8px 0;color:#111827;font-size:14px;font-weight:600;text-align:right;border-bottom:1px solid #e5e7eb;">${escapeHtml(testName)}</td></tr>
      <tr><td style="padding:8px 0;color:#6b7280;font-size:13px;border-bottom:1px solid #e5e7eb;">Stock remaining</td>
          <td style="padding:8px 0;color:#c4973a;font-size:14px;font-weight:700;text-align:right;border-bottom:1px solid #e5e7eb;">${stockQty}</td></tr>
      <tr><td style="padding:8px 0;color:#6b7280;font-size:13px;border-bottom:1px solid #e5e7eb;">Threshold</td>
          <td style="padding:8px 0;color:#111827;font-size:14px;text-align:right;border-bottom:1px solid #e5e7eb;">${threshold}</td></tr>
    </table>
    <div style="text-align:center;">
      <a href="https://portal.avovita.ca/admin/tests" style="display:inline-block;background:#c4973a;color:#0a1a0d;padding:12px 28px;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px;">Manage Tests</a>
    </div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`,
    });
    console.log(`[stripe-webhook] low-stock email sent for ${testName}`);
  } catch (err) {
    console.error(`[stripe-webhook] low-stock email failed for ${testName}:`, err);
  }
}

// ─── Main handler ─────────────────────────────────────────────────────

async function handleCheckoutComplete(session: Stripe.Checkout.Session) {
  const metadata = session.metadata as Record<string, string> | null;

  // ─── CONSULT / OLIGOSCAN BRANCH ─────────────────────────────────
  // Completely separate flow from tests: no cart, no profiles, no
  // FloLabs. Just an order row with appointment_at/appointment_end_at
  // set and a collection_mode tagging which product it is. Clients
  // pick the exact slot upfront (see /api/consults/checkout).
  if (metadata?.avovita_kind === "consult") {
    await handleConsultCheckoutComplete(session);
    return;
  }

  // ─── VERSION ROUTING ────────────────────────────────────────────
  // v2 uses pending_orders pattern; v1 uses chunk reassembly (legacy).
  if (metadata?.version === "2" && metadata?.pending_order_id) {
    await handleCheckoutCompleteV2(session, metadata.pending_order_id);
    return;
  }

  // CHUNK FALLBACK — remove after 2026-04-30
  // This handles Stripe sessions created before the pending_orders migration.
  // If you're reading this past the removal date, delete this block and
  // the reassembleMetadata function.

  const supabase = createServiceRoleClient();

  // ─── 1. Admin notifications — fire immediately, before any DB work ──
  try {
    await sendAdminSms(session);
  } catch (err) {
    console.error("[stripe-webhook] admin SMS error (non-fatal):", err);
  }
  try {
    await sendAdminNotificationEmail(session);
  } catch (err) {
    console.error("[stripe-webhook] admin email error (non-fatal):", err);
  }

  // ─── 2. Idempotency — skip if order already exists ──────────────
  const { data: existingOrder } = await supabase
    .from("orders")
    .select("id")
    .eq("stripe_session_id", session.id)
    .maybeSingle();

  if ((existingOrder as { id: string } | null)?.id) {
    console.log(
      `[stripe-webhook] order already exists for session ${session.id}, skipping`
    );
    return;
  }

  const payload = reassembleMetadata(metadata);
  if (!payload) {
    throw new Error("Could not reassemble checkout metadata");
  }

  const total =
    (session.amount_total ?? Math.round(payload.total * 100)) / 100;
  const isGuest = !payload.account_user_id;

  // ─── 2b. Guest path — auto-create the Supabase account ────────
  // The account is provisioned with email_confirm: true (Stripe payment
  // is sufficient proof of email ownership) and a random temp password
  // the customer never sees. The mandatory set-password gate on the
  // checkout success page replaces the temp password with whatever
  // the customer types — that gate is the only path through after
  // payment. No magic links are involved.
  if (isGuest) {
    // Representative (caregiver) flow: the account is provisioned under
    // the rep's contact info, not whichever patient email Stripe happens
    // to hold. Rep email always wins when present.
    const rep = payload.representative ?? null;
    const guestEmail =
      rep?.email ??
      session.customer_email ??
      session.customer_details?.email;
    if (!guestEmail) {
      throw new Error(
        "Guest checkout has no email on Stripe session or representative payload — cannot provision account"
      );
    }
    try {
      const accountResult = await createOrFindGuestAccount(guestEmail, {
        orgId: payload.org_id ?? null,
        isRepresentative: !!rep,
        phone: rep?.phone ?? null,
      });
      payload.account_user_id = accountResult.accountId;
      console.log(
        `[stripe-webhook] guest account ${accountResult.accountId} ${
          accountResult.created ? "created" : "linked"
        } (alreadyConfirmed=${accountResult.alreadyConfirmed}, org=${payload.org_id ?? "none"})`
      );
    } catch (err) {
      console.error(
        "[stripe-webhook] guest account provisioning failed:",
        err
      );
      throw err;
    }
  }

  // ─── 3. Create the order row ────────────────────────────────────
  const orderInsert = {
    account_id: payload.account_user_id,
    stripe_payment_intent_id:
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : (session.payment_intent?.id ?? null),
    stripe_session_id: session.id,
    status: "confirmed" as const,
    subtotal_cad: payload.subtotal,
    discount_cad: payload.discount_cad ?? 0,
    // Admin-entered quote discount + whole-cart promo code, summed and
    // applied at Stripe as a single amount_off coupon. Kept separate
    // from `discount_cad` (which is only the per-line multi-test
    // discount) so the invoice PDF can display them as their own row.
    additional_discount_cad: payload.additional_discount_cad ?? 0,
    // Dec 2026 all-inclusive $85-per-additional-test saving. Rides
    // through the Stripe coupon amount_off so session.amount_total
    // already nets it out, but the orders row needs its own column
    // so admin surfaces can render the line (otherwise subtotal + GST
    // ≠ total and the deduction looks missing).
    additional_test_discount_cad: payload.additional_test_discount_cad ?? 0,
    home_visit_fee_cad: payload.visit_fees.total,
    // Stripe Tax (automatic_tax: true on the Checkout Session) computes
    // GST and adds it to the customer total. Persist the authoritative
    // value from `total_details.amount_tax` (in cents) so portal/admin
    // views show the right number instead of $0.00.
    tax_cad: (session.total_details?.amount_tax ?? 0) / 100,
    total_cad: total,
    notes: null,
    org_id: payload.org_id ?? null,
    src: payload.src ?? null,
    vitality_check_outcome: payload.vitality_check_outcome ?? "not_offered",
  };

  const { data: orderRaw, error: orderErr } = await supabase
    .from("orders")
    .insert(orderInsert)
    .select("id")
    .single();

  if (orderErr || !orderRaw) {
    throw new Error(`Failed to create order: ${orderErr?.message}`);
  }
  const orderId = (orderRaw as { id: string }).id;

  // (Admin SMS + email to Jenna were already logged to notifications
  // inside sendAdminSms / sendAdminNotificationEmail above, with their
  // real sent/failed status.)

  // ─── 3b. Kit inventory — decrement stock, alert if low ────────
  // Wrapped so stock errors never block order completion.
  try {
    await processKitInventory(supabase, payload);
  } catch (err) {
    console.error("[stripe-webhook] inventory processing failed (non-fatal):", err);
  }

  // ─── 4. Materialise + send confirmation email ──────────────────
  // Single path now — guests went through createOrFindGuestAccount above
  // so payload.account_user_id is always set by this point. No
  // confirmation link is included in the email; the success-page
  // gate is where customers set their password and access the portal.
  await materialiseOrder(supabase, orderId, payload, total);
  await sendOrderConfirmationEmail(
    supabase,
    orderId,
    payload,
    session.id,
    null,
    total
  );

  // FloLabs requisition email — fires immediately since patient
  // identity (name/DOB/sex) is now captured pre-payment on Step 3
  // again. No profile-completion gate needed.
  if (FLOLABS_NOTIFICATIONS_ENABLED) {
    try {
      const { sendFloLabsRequisition } = await import(
        "@/lib/emails/floLabsRequisition"
      );
      await sendFloLabsRequisition(supabase, orderId, payload);
    } catch (err) {
      console.error(
        `[stripe-webhook] FloLabs requisition email failed for order ${orderId}:`,
        err
      );
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════
// V2 HANDLER — pending_orders pattern (tests + supplements + resources)
// ═══════════════════════════════════════════════════════════════════════

async function handleCheckoutCompleteV2(
  session: Stripe.Checkout.Session,
  pendingOrderId: string,
) {
  const supabase = createServiceRoleClient();

  // ─── 1. Fetch pending order ─────────────────────────────────────
  const { data: poRaw, error: poErr } = await supabase
    .from("pending_orders")
    .select("id, cart_snapshot, fulfilled_at")
    .eq("id", pendingOrderId)
    .single();

  if (poErr || !poRaw) {
    throw new Error(`Pending order ${pendingOrderId} not found`);
  }
  const po = poRaw as {
    id: string;
    cart_snapshot: PendingOrderPayload;
    fulfilled_at: string | null;
  };
  if (po.fulfilled_at) {
    console.log(
      `[stripe-webhook-v2] pending order ${pendingOrderId} already fulfilled, skipping`,
    );
    return;
  }
  const p = po.cart_snapshot;

  // ─── 2. Idempotency — skip if order already exists ──────────────
  const { data: existingOrder } = await supabase
    .from("orders")
    .select("id")
    .eq("stripe_session_id", session.id)
    .maybeSingle();
  if ((existingOrder as { id: string } | null)?.id) {
    console.log(
      `[stripe-webhook-v2] order already exists for session ${session.id}, skipping`,
    );
    return;
  }

  // ─── 3. Build line-type summary for admin notifications ─────────
  const testCount = (p.test_assignments ?? []).length;
  const suppCount = p.cart_items.filter(
    (i) => i.line_type === "supplement",
  ).length;
  const resCount = p.cart_items.filter(
    (i) => i.line_type === "resource",
  ).length;
  const lineTypeSummary = [
    testCount > 0 ? `${testCount} test${testCount !== 1 ? "s" : ""}` : null,
    suppCount > 0
      ? `${suppCount} supplement${suppCount !== 1 ? "s" : ""}`
      : null,
    resCount > 0
      ? `${resCount} resource${resCount !== 1 ? "s" : ""}`
      : null,
  ]
    .filter(Boolean)
    .join(", ");

  const amountCad = ((session.amount_total ?? 0) / 100).toFixed(2);

  // ─── 4. Admin SMS ───────────────────────────────────────────────
  const contactName = p.has_tests
    ? (() => {
        const holder = p.persons?.find((per) => per.is_account_holder);
        return holder
          ? `${holder.first_name} ${holder.last_name}`
          : "Unknown";
      })()
    : `${p.contact_first_name ?? ""} ${p.contact_last_name ?? ""}`.trim() ||
      "Unknown";

  try {
    if (twilioClient) {
      const adminPhones = [process.env.ADMIN_PHONE_NUMBER].filter(
        (ph): ph is string => !!ph && ph.length > 5,
      );

      // Build SKU list for the SMS body via the shared helper. We
      // look up tests by id (deduped, preserving cart order) and
      // drop SKU-null rows so the message never contains "null".
      const testIds = [
        ...new Set((p.test_assignments ?? []).map((a) => a.test_id)),
      ];
      const testSkus: string[] = [];
      if (testIds.length > 0) {
        const { data: testsRaw } = await supabase
          .from("tests")
          .select("id, sku")
          .in("id", testIds);
        const skuById = new Map(
          ((testsRaw ?? []) as Array<{ id: string; sku: string | null }>).map(
            (t) => [t.id, t.sku],
          ),
        );
        const seen = new Set<string>();
        for (const a of p.test_assignments ?? []) {
          if (seen.has(a.test_id)) continue;
          seen.add(a.test_id);
          const sku = skuById.get(a.test_id);
          if (sku) testSkus.push(sku);
        }
      }

      const holder = p.has_tests
        ? p.persons?.find((per) => per.is_account_holder)
        : null;
      const firstName =
        holder?.first_name ?? p.contact_first_name ?? null;
      const lastName = holder?.last_name ?? p.contact_last_name ?? null;
      const smsBody = buildAdminOrderSmsBody({
        orderIdShort: session.id.slice(-8).toUpperCase(),
        totalCad: (session.amount_total ?? 0) / 100,
        testSkus,
        firstName,
        lastName,
        emailPrefix: session.customer_email?.split("@")[0] ?? null,
      });

      for (const phone of adminPhones) {
        try {
          await twilioClient.messages.create({
            from: TWILIO_FROM,
            to: phone,
            body: smsBody,
          });
          await logNotification(supabase, {
            channel: "sms",
            template: "order_notification_admin",
            recipient: phone,
            status: "sent",
          });
        } catch (err) {
          console.error(
            `[stripe-webhook-v2] SMS to ${phone} failed:`,
            err,
          );
          await logNotification(supabase, {
            channel: "sms",
            template: "order_notification_admin",
            recipient: phone,
            status: "failed",
            error_message: String(err),
          });
        }
      }
    }
  } catch (err) {
    console.error("[stripe-webhook-v2] admin SMS error (non-fatal):", err);
  }

  // ─── 5. Admin email to Jenna ────────────────────────────────────
  const coordinatedFlag =
    p.supplement_fulfillment === "coordinated"
      ? `<tr><td colspan="2" style="padding:12px 0;color:#c4973a;font-size:13px;font-weight:700;border-bottom:1px solid #1a3d22;">⚠ COORDINATED DELIVERY — follow up with client for supplement pickup/delivery</td></tr>`
      : "";

  try {
    await resend.emails.send({
      from: process.env.RESEND_FROM_ORDERS!,
      to: "jenna@avovita.ca",
      subject: "AvoVita — New Order Received",
      html: `<!DOCTYPE html>
<html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#0a1a0d;border-radius:12px;overflow:hidden;">
  <tr><td style="background:#0f2614;padding:28px 32px;text-align:center;border-bottom:3px solid #c4973a;">
    <h1 style="margin:0;font-size:24px;font-family:Georgia,'Cormorant Garamond',serif;color:#ffffff;">AvoVita <span style="color:#c4973a;">Wellness</span></h1>
    <p style="margin:6px 0 0;font-size:12px;color:#8dc63f;">NEW ORDER NOTIFICATION</p>
  </td></tr>
  <tr><td style="padding:32px;">
    <h2 style="margin:0 0 16px;font-size:22px;font-family:Georgia,serif;color:#ffffff;">New Order Received</h2>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
      <tr><td style="padding:8px 0;color:#6ab04c;font-size:13px;border-bottom:1px solid #1a3d22;">Client</td>
          <td style="padding:8px 0;color:#ffffff;font-size:14px;font-weight:600;text-align:right;border-bottom:1px solid #1a3d22;">${escapeHtml(contactName)}</td></tr>
      <tr><td style="padding:8px 0;color:#6ab04c;font-size:13px;border-bottom:1px solid #1a3d22;">Items</td>
          <td style="padding:8px 0;color:#ffffff;font-size:14px;font-weight:600;text-align:right;border-bottom:1px solid #1a3d22;">${escapeHtml(lineTypeSummary)}</td></tr>
      <tr><td style="padding:8px 0;color:#6ab04c;font-size:13px;border-bottom:1px solid #1a3d22;">Total</td>
          <td style="padding:8px 0;color:#c4973a;font-size:14px;font-weight:600;text-align:right;border-bottom:1px solid #1a3d22;">$${amountCad} CAD</td></tr>
      ${coordinatedFlag}
    </table>
    <div style="text-align:center;">
      <a href="https://portal.avovita.ca/admin/orders" style="display:inline-block;background:#c4973a;color:#0a1a0d;padding:12px 28px;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px;">View in Admin Panel</a>
    </div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`,
    });
    await logNotification(supabase, {
      channel: "email",
      template: "order_notification_admin",
      recipient: "jenna@avovita.ca",
      status: "sent",
    });
  } catch (err) {
    console.error("[stripe-webhook-v2] admin email failed:", err);
    await logNotification(supabase, {
      channel: "email",
      template: "order_notification_admin",
      recipient: "jenna@avovita.ca",
      status: "failed",
      error_message: String(err),
    });
  }

  // ─── 6. Guest account provisioning ──────────────────────────────
  // email_confirm: true at creation time, no magic links. The
  // mandatory password gate on the success page replaces the temp
  // password before the customer reaches the portal.
  const total =
    (session.amount_total ?? Math.round(p.total * 100)) / 100;
  const isGuest = !p.account_user_id;

  if (isGuest) {
    const rep = p.representative ?? null;
    const guestEmail =
      rep?.email ??
      p.contact_email ??
      session.customer_email ??
      session.customer_details?.email;
    if (!guestEmail) {
      throw new Error(
        "Guest checkout has no email — cannot provision account",
      );
    }
    const accountResult = await createOrFindGuestAccount(guestEmail, {
      orgId: p.org_id ?? null,
      isRepresentative: !!rep,
      phone: rep?.phone ?? p.contact_phone ?? null,
    });
    p.account_user_id = accountResult.accountId;
    console.log(
      `[stripe-webhook-v2] guest account ${accountResult.accountId} ${
        accountResult.created ? "created" : "linked"
      }`,
    );
  }

  // ─── 7. Create order row ────────────────────────────────────────
  const orderInsert = {
    account_id: p.account_user_id,
    stripe_payment_intent_id:
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : (session.payment_intent?.id ?? null),
    stripe_session_id: session.id,
    status: "confirmed" as const,
    subtotal_cad: p.subtotal_tests + p.subtotal_supplements + p.subtotal_resources,
    discount_cad: p.test_discount,
    home_visit_fee_cad: p.visit_fees?.total ?? 0,
    // Authoritative tax from Stripe Tax (automatic_tax on the session).
    tax_cad: (session.total_details?.amount_tax ?? 0) / 100,
    total_cad: total,
    notes: null,
    org_id: p.org_id ?? null,
    src: p.src ?? null,
    // Supplement fields
    has_supplements: p.has_supplements,
    supplement_fulfillment: p.supplement_fulfillment ?? null,
    supplement_shipping_fee_cad: p.supplement_shipping_fee_cad ?? 0,
    supplement_shipping_address: p.supplement_shipping_address ?? null,
    is_out_of_town: p.is_out_of_town ?? false,
    // Unified / mixed-cart path doesn't currently trigger the Vitality
    // Check modal (promo gated to test-only carts in the trigger
    // effect), but stamp the column anyway so admin queries treat the
    // field as never-null.
    vitality_check_outcome: "not_offered" as const,
  };

  const { data: orderRaw, error: orderErr } = await supabase
    .from("orders")
    .insert(orderInsert)
    .select("id")
    .single();
  if (orderErr || !orderRaw) {
    throw new Error(`Failed to create order: ${orderErr?.message}`);
  }
  const orderId = (orderRaw as { id: string }).id;

  // ─── 8. Test lines — delegate to existing materialiseOrder ──────
  if (p.has_tests && p.persons && p.test_assignments && p.collection_address && p.visit_fees) {
    // Build the v1-compatible OrderMetadataPayload for materialiseOrder
    const v1Payload = {
      version: 1 as const,
      account_user_id: p.account_user_id,
      collection_address: p.collection_address,
      persons: p.persons.map((per) => ({
        index: per.index,
        is_account_holder: per.is_account_holder,
        first_name: per.first_name.trim(),
        last_name: per.last_name.trim(),
        date_of_birth: per.date_of_birth,
        biological_sex: per.biological_sex as "male" | "female" | "intersex",
        relationship: per.relationship as string | null,
        phone: per.phone ?? null,
        wants_own_account: per.wants_own_account ?? false,
        own_account_email: per.own_account_email ?? null,
      })),
      assignments: p.test_assignments,
      visit_fees: p.visit_fees,
      subtotal: p.subtotal_tests,
      discount_cad: p.test_discount,
      total: p.total,
      org_id: p.org_id ?? null,
      representative: p.representative ?? null,
      custom_lines: p.custom_lines ?? [],
    };

    // materialiseOrder creates profiles + test order_lines + visit_group
    await materialiseOrder(supabase, orderId, v1Payload, total);

    // Kit inventory
    try {
      await processKitInventory(supabase, v1Payload);
    } catch (err) {
      console.error(
        "[stripe-webhook-v2] inventory processing failed (non-fatal):",
        err,
      );
    }

    // Patient confirmation email for test orders. No confirmation
    // link — the success-page password gate replaces the magic link.
    await sendOrderConfirmationEmail(
      supabase,
      orderId,
      v1Payload,
      session.id,
      null,
      total,
    );

    // FloLabs requisition — fires immediately now that patient
    // identity is captured pre-payment.
    if (FLOLABS_NOTIFICATIONS_ENABLED) {
      try {
        const { sendFloLabsRequisition } = await import(
          "@/lib/emails/floLabsRequisition"
        );
        await sendFloLabsRequisition(supabase, orderId, v1Payload);
      } catch (err) {
        console.error(
          `[stripe-webhook-v2] FloLabs requisition email failed for order ${orderId}:`,
          err,
        );
      }
    }
  }

  // ─── 9. Supplement lines — insert order_lines ───────────────────
  if (p.has_supplements) {
    const suppItems = p.cart_items.filter(
      (i) => i.line_type === "supplement",
    );
    const suppLines = suppItems.map((item) => {
      if (item.line_type !== "supplement")
        throw new Error("unreachable");
      return {
        order_id: orderId,
        line_type: "supplement" as const,
        supplement_id: item.supplement_id,
        test_id: null,
        resource_id: null,
        profile_id: null,
        quantity: item.quantity,
        unit_price_cad: item.price_cad,
      };
    });
    const { error: suppErr } = await supabase
      .from("order_lines")
      .insert(suppLines);
    if (suppErr) {
      console.error(
        `[stripe-webhook-v2] Failed to create supplement order_lines: ${suppErr.message}`,
      );
    }

    // Supplement inventory decrement
    try {
      for (const item of suppItems) {
        if (item.line_type !== "supplement") continue;
        const { data: suppRow } = await supabase
          .from("supplements")
          .select("id, name, track_inventory, stock_qty, low_stock_threshold")
          .eq("id", item.supplement_id)
          .single();
        const s = suppRow as {
          id: string;
          name: string;
          track_inventory: boolean;
          stock_qty: number;
          low_stock_threshold: number;
        } | null;
        if (!s?.track_inventory) continue;
        const next = Math.max(0, s.stock_qty - item.quantity);
        await supabase
          .from("supplements")
          .update({ stock_qty: next })
          .eq("id", s.id);
        console.log(
          `[stripe-webhook-v2] supplement stock ${s.name}: ${s.stock_qty} -> ${next}`,
        );
      }
    } catch (err) {
      console.error(
        "[stripe-webhook-v2] supplement inventory error (non-fatal):",
        err,
      );
    }
  }

  // ─── 9b. Custom lines — insert order_lines (line_type='custom') ──
  // Each entry on p.custom_lines becomes one order_lines row carrying
  // the customer-facing description, the locked admin-set amount, and
  // the admin-only internal notes (which never appear on any customer
  // surface but are surfaced in the admin order detail panel).
  if (p.custom_lines && p.custom_lines.length > 0) {
    const customLines = p.custom_lines.map((c) => ({
      order_id: orderId,
      line_type: "custom" as const,
      test_id: null,
      supplement_id: null,
      resource_id: null,
      profile_id: null,
      quantity: 1,
      unit_price_cad: c.amount_cad,
      custom_description: c.description,
      custom_notes: c.notes ?? null,
    }));
    const { error: customErr } = await supabase
      .from("order_lines")
      .insert(customLines);
    if (customErr) {
      console.error(
        `[stripe-webhook-v2] Failed to create custom order_lines: ${customErr.message}`,
      );
    }
  }

  // ─── 10. Resource lines — insert order_lines ────────────────────
  if (p.has_resources) {
    const resItems = p.cart_items.filter(
      (i) => i.line_type === "resource",
    );
    const resLines = resItems.map((item) => {
      if (item.line_type !== "resource") throw new Error("unreachable");
      return {
        order_id: orderId,
        line_type: "resource" as const,
        resource_id: item.resource_id,
        test_id: null,
        supplement_id: null,
        profile_id: null,
        quantity: 1,
        unit_price_cad: item.price_cad,
      };
    });
    const { error: resErr } = await supabase
      .from("order_lines")
      .insert(resLines);
    if (resErr) {
      console.error(
        `[stripe-webhook-v2] Failed to create resource order_lines: ${resErr.message}`,
      );
    }

    // Phase R3: Fulfill each paid resource — create purchase row + send
    // download email. Each call is wrapped in try/catch so a failure on
    // one resource doesn't break the others or the overall webhook.
    for (const item of resItems) {
      if (item.line_type !== "resource") continue;
      const buyerEmail =
        p.contact_email ??
        session.customer_email ??
        session.customer_details?.email ??
        "";
      try {
        const result = await fulfillResourcePurchase({
          resourceId: item.resource_id,
          email: buyerEmail,
          orderId,
          accountId: p.account_user_id ?? null,
        });
        console.log(
          `[stripe-webhook-v2] Resource fulfilled: ${item.resource_id} → purchase ${result.purchaseId}`,
        );
      } catch (err) {
        console.error(
          `[stripe-webhook-v2] Failed to fulfill resource ${item.resource_id}:`,
          err,
        );
        // Do not rethrow — other resources should still fulfill, and
        // the order itself should still complete.
      }
    }
  }

  // ─── 11. Send confirmation email for non-test orders ────────────
  // Test orders get their email from materialiseOrder above.
  // Supplement-only and resource-only orders need a simpler email.
  if (!p.has_tests) {
    try {
      const recipientEmail =
        p.contact_email ??
        session.customer_email ??
        session.customer_details?.email;
      if (recipientEmail) {
        const orderIdShort = orderId.slice(0, 8).toUpperCase();
        await resend.emails.send({
          from: process.env.RESEND_FROM_ORDERS!,
          to: recipientEmail,
          subject: `AvoVita — Order Confirmed (#${orderIdShort})`,
          html: `<!DOCTYPE html>
<html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#0a1a0d;border-radius:12px;overflow:hidden;">
  <tr><td style="background:#0f2614;padding:28px 32px;text-align:center;border-bottom:3px solid #c4973a;">
    <h1 style="margin:0;font-size:24px;font-family:Georgia,'Cormorant Garamond',serif;color:#ffffff;">AvoVita <span style="color:#c4973a;">Wellness</span></h1>
    <p style="margin:6px 0 0;font-size:12px;color:#8dc63f;">ORDER CONFIRMED</p>
  </td></tr>
  <tr><td style="padding:32px;">
    <h2 style="margin:0 0 8px;font-size:22px;font-family:Georgia,serif;color:#ffffff;">Thank you, ${escapeHtml(p.contact_first_name ?? "")}!</h2>
    <p style="margin:0 0 24px;font-size:14px;color:#e8d5a3;">Order #${orderIdShort} · $${amountCad} CAD</p>
    <p style="margin:0 0 8px;font-size:14px;color:#e8d5a3;">${escapeHtml(lineTypeSummary)}</p>
    ${p.has_resources ? '<p style="margin:16px 0 0;font-size:13px;color:#8dc63f;">Your download link(s) will be emailed separately once fulfillment is ready.</p>' : ""}
    ${p.supplement_fulfillment === "coordinated" ? '<p style="margin:16px 0 0;font-size:13px;color:#c4973a;">You selected coordinated delivery — we\'ll be in touch to arrange pickup or delivery.</p>' : ""}
  </td></tr>
  <tr><td style="padding:12px 32px;background:#0f2614;border-top:1px solid #1a3d22;text-align:center;">
    <p style="margin:0;font-size:11px;color:#6ab04c;">AvoVita Inc. · GST/HST #: 735160749RT0001</p>
  </td></tr>
</table>
</td></tr></table>
</body></html>`,
        });
        await logNotification(supabase, {
          channel: "email",
          template: "order_confirmation_v2",
          recipient: recipientEmail,
          status: "sent",
        });
      }
    } catch (err) {
      console.error(
        "[stripe-webhook-v2] customer confirmation email failed (non-fatal):",
        err,
      );
    }
  }

  // ─── 12. Mark pending order as fulfilled ─────────────────────────
  await supabase
    .from("pending_orders")
    .update({ fulfilled_at: new Date().toISOString() })
    .eq("id", pendingOrderId);

  console.log(
    `[stripe-webhook-v2] order ${orderId} created (${lineTypeSummary})`,
  );
}

// ─── Consult / OligoScan checkout handler ─────────────────────────────

/**
 * Finalises a consult or OligoScan booking after Stripe payment.
 *
 * Writes an orders row with order_type='consult', collection_mode set
 * to the product slug (consult | consult_virtual | oligoscan), and
 * the appointment window pinned. The existing /admin/clinic day grid
 * renders it alongside test appointments without any code change.
 *
 * Side effects deliberately left for PR 3 (email + Zoom auto-create)
 * and PR 7 (2-hour reminder). This function only owns the order row
 * + slot-hold consumption, and is idempotent on re-delivery.
 */
async function handleConsultCheckoutComplete(session: Stripe.Checkout.Session) {
  const metadata = session.metadata as Record<string, string> | null;
  if (!metadata) throw new Error("Consult session missing metadata");

  const productSlug = metadata.product_slug;
  const appointmentAt = metadata.appointment_at;
  const appointmentEndAt = metadata.appointment_end_at;
  const holdId = metadata.hold_id;
  const firstName = metadata.first_name ?? "";
  const lastName = metadata.last_name ?? "";
  const phone = metadata.phone ?? "";
  const smsOptIn = metadata.sms_reminders_opted_in === "true";

  const clientEmail =
    session.customer_details?.email?.toLowerCase().trim() ??
    session.customer_email?.toLowerCase().trim() ??
    "";

  if (
    !clientEmail ||
    !productSlug ||
    !appointmentAt ||
    !appointmentEndAt
  ) {
    throw new Error("Consult session metadata incomplete");
  }

  const supabase = createServiceRoleClient();

  // Idempotency — if a prior delivery already wrote this order, bail.
  const { data: existing } = await supabase
    .from("orders")
    .select("id")
    .eq("stripe_session_id", session.id)
    .maybeSingle();
  if (existing) return;

  const guest = await createOrFindGuestAccount(clientEmail, {
    phone: phone || null,
  });

  // Upsert a patient_profile keyed on (account_id, is_primary) so a
  // repeat consult client doesn't get a duplicate profile row. For
  // consults we only need name + phone — DOB / sex / address stay
  // NULL (migration 030 relaxed DOB+sex; address columns are already
  // nullable).
  const { data: existingProfile } = await supabase
    .from("patient_profiles")
    .select("id")
    .eq("account_id", guest.accountId)
    .eq("is_primary", true)
    .maybeSingle();

  let profileId = (existingProfile as { id: string } | null)?.id ?? null;
  if (!profileId) {
    const { data: insertedProfile, error: profErr } = await supabase
      .from("patient_profiles")
      .insert({
        account_id: guest.accountId,
        first_name: firstName || null,
        last_name: lastName || null,
        phone: phone || null,
        is_primary: true,
        relationship: "account_holder",
      })
      .select("id")
      .single();
    if (profErr) {
      console.error("[consult-webhook] profile insert failed", profErr);
    } else if (insertedProfile) {
      profileId = (insertedProfile as { id: string }).id;
    }
  } else if (firstName || lastName || phone) {
    await supabase
      .from("patient_profiles")
      .update({
        first_name: firstName || undefined,
        last_name: lastName || undefined,
        phone: phone || undefined,
      })
      .eq("id", profileId);
  }

  const amountTotalCents = session.amount_total ?? 0;
  const taxCents = session.total_details?.amount_tax ?? 0;
  const subtotalCents = amountTotalCents - taxCents;

  // ─── Zoom meeting creation (virtual consults only) ───────────────
  // Runs before the order insert so the join URL lands on the row
  // in a single write. Soft-fails — a Zoom outage shouldn't break
  // checkout; the order still lands and Jenna can send a link by hand.
  let zoomMeetingId: string | null = null;
  let zoomJoinUrl: string | null = null;
  let zoomStartUrl: string | null = null;
  if (productSlug === "consult_virtual") {
    const { hasZoomCredentials, createZoomMeeting } = await import(
      "@/lib/zoom/client"
    );
    if (hasZoomCredentials()) {
      try {
        const durationMin = Math.round(
          (new Date(appointmentEndAt).getTime() -
            new Date(appointmentAt).getTime()) /
            60_000,
        );
        const clientDisplayName =
          [firstName, lastName].filter(Boolean).join(" ").trim() ||
          clientEmail;
        const meeting = await createZoomMeeting({
          topic: `AvoVita Consult — ${clientDisplayName}`,
          startTime: appointmentAt,
          durationMinutes: durationMin,
          agenda:
            "AvoVita virtual consult with Jenna. No Zoom account needed to join.",
        });
        zoomMeetingId = meeting.meeting_id;
        zoomJoinUrl = meeting.join_url;
        zoomStartUrl = meeting.start_url;
      } catch (zoomErr) {
        console.error("[consult-webhook] Zoom create failed", zoomErr);
        // fall through to "link to follow" copy in the email
      }
    }
  }

  const { data: orderRow, error: orderErr } = await supabase
    .from("orders")
    .insert({
      account_id: guest.accountId,
      stripe_session_id: session.id,
      stripe_payment_intent_id:
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : (session.payment_intent?.id ?? null),
      status: "complete",
      order_type: "consult",
      collection_mode: productSlug,
      appointment_at: appointmentAt,
      appointment_end_at: appointmentEndAt,
      subtotal_cad: subtotalCents / 100,
      tax_cad: taxCents / 100,
      total_cad: amountTotalCents / 100,
      sms_reminders_opted_in: smsOptIn,
      zoom_meeting_id: zoomMeetingId,
      zoom_join_url: zoomJoinUrl,
      zoom_start_url: zoomStartUrl,
    })
    .select("id")
    .single();

  if (orderErr || !orderRow) {
    throw new Error(
      `consult order insert failed: ${orderErr?.message ?? "no row returned"}`,
    );
  }

  // Consume the hold so /api/consults/availability stops treating its
  // window as reserved. We still set consumed_at (vs. deleting) so
  // the row remains as a paper trail for debugging.
  if (holdId) {
    await supabase
      .from("consult_slot_holds")
      .update({ consumed_at: new Date().toISOString() })
      .eq("id", holdId);
  }

  // ─── Emails ─────────────────────────────────────────────────────
  // Both emails are best-effort: we log failures and keep going. The
  // order + Zoom link are already persisted, so Jenna can re-send
  // manually from the admin view if Resend misbehaves.
  try {
    const {
      renderClientConsultConfirmation,
      clientConsultConfirmationSubject,
      renderJennaConsultNotification,
      jennaConsultNotificationSubject,
    } = await import("@/lib/emails/consultConfirmation");
    const { CONSULT_PRODUCTS } = await import("@/lib/consults/products");

    const product =
      CONSULT_PRODUCTS[productSlug as keyof typeof CONSULT_PRODUCTS];
    const delivery: "in_person" | "virtual" =
      product?.delivery ?? (productSlug === "consult_virtual" ? "virtual" : "in_person");
    const totalCad = amountTotalCents / 100;
    const gstCad = taxCents / 100;
    const clientName =
      [firstName, lastName].filter(Boolean).join(" ").trim() || clientEmail;
    const appUrl =
      process.env.NEXT_PUBLIC_APP_URL ?? "https://portal.avovita.ca";
    const adminLinkUrl = `${appUrl}/admin/clinic?date=${new Date(
      appointmentAt,
    ).toLocaleDateString("en-CA", { timeZone: "America/Edmonton" })}`;

    const clientHtml = renderClientConsultConfirmation({
      firstName: firstName || "there",
      productSlug: productSlug as keyof typeof CONSULT_PRODUCTS,
      productName: product?.name ?? "Consult",
      appointmentStartIso: appointmentAt,
      appointmentEndIso: appointmentEndAt,
      totalCad,
      gstCad,
      delivery,
      zoomJoinUrl,
    });
    const clientSubject = clientConsultConfirmationSubject(
      product?.name ?? "Consult",
      appointmentAt,
    );

    await resend.emails.send({
      from: process.env.RESEND_FROM_ORDERS!,
      to: clientEmail,
      subject: clientSubject,
      html: clientHtml,
    });
    await logNotification(supabase, {
      channel: "email",
      template: "consult_confirmation",
      recipient: clientEmail,
      status: "sent",
      account_id: guest.accountId,
      order_id: orderRow.id,
    });

    const jennaHtml = renderJennaConsultNotification({
      clientName,
      clientEmail,
      clientPhone: phone || null,
      productName: product?.name ?? "Consult",
      appointmentStartIso: appointmentAt,
      appointmentEndIso: appointmentEndAt,
      delivery,
      zoomJoinUrl,
      adminLinkUrl,
      totalCad,
      smsOptIn,
    });
    const jennaSubject = jennaConsultNotificationSubject(
      product?.name ?? "Consult",
      clientName,
      appointmentAt,
    );
    await resend.emails.send({
      from: process.env.RESEND_FROM_ORDERS!,
      to: "jenna@avovita.ca",
      subject: jennaSubject,
      html: jennaHtml,
    });
    await logNotification(supabase, {
      channel: "email",
      template: "consult_jenna_notification",
      recipient: "jenna@avovita.ca",
      status: "sent",
      account_id: guest.accountId,
      order_id: orderRow.id,
    });
  } catch (emailErr) {
    console.error("[consult-webhook] email send failed", emailErr);
  }
}

// ─── Invoice payment handlers (Phase 2) ───────────────────────────────

/**
 * Fired when a Stripe Invoice is paid via the hosted page (Flow A or
 * Flow B). Looks up our invoices row by stripe_invoice_id, updates
 * status to 'paid', and depending on invoice_type either flips the
 * related order_lines to 'paid' (Flow A) or creates a lightweight
 * 'products' order so the purchase shows up in the customer's portal
 * (Flow B).
 *
 * Idempotent: a duplicate event (Stripe retries on 5xx) is a no-op
 * once the row is already 'paid'.
 *
 * Phase-3 note: the order_amendment branch currently flips ALL unpaid
 * order_lines for the parent order_id. Phase 3 adds a
 * order_lines.invoice_id column so concurrent amendments only flip
 * their own rows. Until then, the rare two-in-flight case can be
 * resolved manually.
 */
async function handleInvoicePaid(stripeInvoice: Stripe.Invoice) {
  if (!stripeInvoice.id) return;
  const supabase = createServiceRoleClient();

  const { data: rowRaw } = await supabase
    .from("invoices")
    .select(
      "id, invoice_number, account_id, profile_id, order_id, invoice_type, status, total_cad, tax_cad",
    )
    .eq("stripe_invoice_id", stripeInvoice.id)
    .maybeSingle();
  const row = rowRaw as {
    id: string;
    invoice_number: string;
    account_id: string;
    profile_id: string | null;
    order_id: string | null;
    invoice_type: "products" | "order_amendment";
    status: "draft" | "sent" | "paid" | "void";
    total_cad: number;
    tax_cad: number | null;
  } | null;
  if (!row) {
    console.warn(
      `[stripe-webhook] invoice.paid for unknown stripe_invoice_id ${stripeInvoice.id}`,
    );
    return;
  }
  if (row.status === "paid") {
    // Replay — nothing to do.
    return;
  }
  if (row.status === "void") {
    // Edge case: Stripe paid an invoice we'd already voided locally.
    // Don't silently flip back; flag for manual review.
    console.warn(
      `[stripe-webhook] invoice.paid fired for already-voided invoice ${row.invoice_number}`,
    );
    return;
  }

  // Stripe SDK 2026-03-25.dahlia replaced Invoice.payment_intent with
  // an Invoice.payments list. Walk the list for the first paid entry
  // and pull its payment_intent id (string or Charge object).
  const paymentEntries = stripeInvoice.payments?.data ?? [];
  let paymentIntentId: string | null = null;
  for (const entry of paymentEntries) {
    if (entry.status !== "paid") continue;
    const pi = entry.payment.payment_intent;
    if (typeof pi === "string") {
      paymentIntentId = pi;
      break;
    }
    if (pi && typeof pi === "object" && "id" in pi) {
      paymentIntentId = pi.id;
      break;
    }
  }

  await supabase
    .from("invoices")
    .update({
      status: "paid",
      paid_at: new Date().toISOString(),
      stripe_payment_intent_id: paymentIntentId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);

  // Hoisted for use by both invoice-type branches AND the manual-
  // invoice booking alert below. The alert fires whenever a paid
  // manual invoice contains test lines so FloLabs + the admins know
  // to schedule collection — manual invoices skip the checkout flow
  // that normally triggers the FloLabs requisition.
  const { data: lineRowsRaw } = await supabase
    .from("invoice_line_items")
    .select(
      "line_type, test_id, supplement_id, description, quantity, unit_price_cad, line_total_cad, sort_order",
    )
    .eq("invoice_id", row.id)
    .order("sort_order", { ascending: true });
  type ILine = {
    line_type:
      | "test"
      | "supplement"
      | "service"
      | "custom"
      | "shipping"
      | "discount";
    test_id: string | null;
    supplement_id: string | null;
    description: string;
    quantity: number;
    unit_price_cad: number;
    line_total_cad: number;
    sort_order: number;
  };
  const lineRows = (lineRowsRaw as ILine[] | null) ?? [];

  let createdProductsOrderId: string | null = null;

  if (row.invoice_type === "order_amendment" && row.order_id) {
    // Flip all unpaid lines on the parent order. See phase-3 note above.
    await supabase
      .from("order_lines")
      .update({ payment_status: "paid" })
      .eq("order_id", row.order_id)
      .eq("payment_status", "unpaid");
  }

  if (row.invoice_type === "products") {
    // Create a lightweight 'products' order so this purchase shows up
    // in the customer's portal Orders list. No collection_address, no
    // appointment — the manual-invoice booking alert below handles
    // the FloLabs heads-up when test lines are present.
    const { data: orderInsertRaw, error: orderInsErr } = await supabase
      .from("orders")
      .insert({
        account_id: row.account_id,
        stripe_payment_intent_id: paymentIntentId,
        status: "complete",
        order_type: "products",
        subtotal_cad: lineRows
          .filter((l) => l.line_type !== "discount")
          .reduce((s, l) => s + l.line_total_cad, 0),
        total_cad: row.total_cad,
        // Copy the GST the invoice already collected from Stripe so
        // the auto-created order's portal view shows the right number.
        tax_cad: row.tax_cad ?? 0,
        notes: `Auto-created from invoice ${row.invoice_number}`,
      })
      .select("id")
      .single();
    if (orderInsErr || !orderInsertRaw) {
      console.error(
        "[stripe-webhook] failed to create products order:",
        orderInsErr,
      );
      return;
    }
    const newOrderId = (orderInsertRaw as { id: string }).id;
    createdProductsOrderId = newOrderId;

    // Mirror the invoice lines onto order_lines so the portal renders
    // the same items. Each is paid by definition.
    //
    // profile_id is NOT NULL on order_lines. Invoices don't always
    // carry one (Flow B standalone invoices for a walk-in supplement
    // purchase have no assigned profile); fall back to the account's
    // primary profile so the mirror still runs. If neither is set,
    // skip the mirror and let the details API render from
    // invoice_line_items instead — order.subtotal_cad + total_cad
    // still reconcile without order_lines.
    let profileIdForLines = row.profile_id;
    if (!profileIdForLines) {
      const { data: primaryProfile } = await supabase
        .from("patient_profiles")
        .select("id")
        .eq("account_id", row.account_id)
        .eq("is_primary", true)
        .maybeSingle();
      profileIdForLines =
        (primaryProfile as { id: string } | null)?.id ?? null;
    }
    // Mirror only 'test' and 'supplement' invoice lines onto order_lines.
    //
    // Why: order_lines has a compound check constraint
    // (`order_lines_type_fk_check`) that requires resource lines to
    // have `resource_id NOT NULL`. Invoice `custom` / `service` /
    // `shipping` lines are pass-through fees (Collection Fees,
    // shipping, expedite) with no matching row in the `resources`
    // catalog, so the prior mirror wrote a `resource` row with
    // `resource_id = NULL` — the whole batch insert then failed the
    // constraint and rolled back, so NO lines got created (including
    // the perfectly valid test/supplement rows). That silent bug is
    // why Dean, Adam, allan, Colleen, Kelvin, Karene, Brian and
    // anyone else with a Collection Fees invoice all had zero
    // order_lines even though their orders posted.
    //
    // Test/supplement lines carry the medical + fulfillment data;
    // fee lines only need to exist in `invoice_line_items` (which
    // stays as the source of truth for the PDF, portal display via
    // the details API fallback, and financial totals). Skipping the
    // fee mirror unblocks every future paid invoice with no data loss.
    const MIRRORABLE_LINE_TYPES = new Set(["test", "supplement"]);
    if (lineRows.length > 0 && profileIdForLines) {
      const orderLineInserts = lineRows
        .filter(
          (l) =>
            MIRRORABLE_LINE_TYPES.has(l.line_type) &&
            // Skip malformed lines: test line without a test_id or
            // supplement line without a supplement_id would also fail
            // the check constraint. This shouldn't happen for lines
            // picked from the catalog, but guards against freeform
            // entries.
            ((l.line_type === "test" && l.test_id) ||
              (l.line_type === "supplement" && l.supplement_id)),
        )
        .map((l) => ({
          order_id: newOrderId,
          line_type: l.line_type as "test" | "supplement",
          test_id: l.line_type === "test" ? l.test_id : null,
          supplement_id:
            l.line_type === "supplement" ? l.supplement_id : null,
          // profile_id constraint per migration 012:
          //   test lines require it, supplement lines require it null.
          profile_id: l.line_type === "test" ? profileIdForLines : null,
          quantity: l.quantity,
          unit_price_cad: l.unit_price_cad,
          payment_status: "paid",
        }));
      if (orderLineInserts.length > 0) {
        await supabase.from("order_lines").insert(orderLineInserts);
      }
    }

    // Link the invoice back to the new order for the portal join.
    await supabase
      .from("invoices")
      .update({ order_id: newOrderId })
      .eq("id", row.id);
  }

  // Manual-invoice booking alert — fires when a paid invoice contains
  // at least one test line. Manual invoices bypass the checkout flow
  // that normally triggers the FloLabs requisition, so without this
  // alert a paid test on a manual invoice would silently sit unbooked.
  // Non-blocking: a mail failure must not fail the webhook.
  const testLines = lineRows.filter(
    (l) => l.line_type === "test" && !!l.test_id,
  );
  if (testLines.length > 0) {
    try {
      const { sendManualInvoiceBookingAlert } = await import(
        "@/lib/emails/manualInvoiceBookingAlert"
      );
      await sendManualInvoiceBookingAlert(supabase, {
        invoice_id: row.id,
        invoice_number: row.invoice_number,
        invoice_type: row.invoice_type,
        account_id: row.account_id,
        profile_id: row.profile_id,
        parent_order_id: row.order_id,
        created_order_id: createdProductsOrderId,
        total_cad: row.total_cad,
        test_lines: testLines.map((l) => ({
          test_id: l.test_id,
          quantity: l.quantity,
        })),
      });
    } catch (err) {
      console.error(
        `[stripe-webhook] manual-invoice booking alert failed for ${row.invoice_number}:`,
        err,
      );
    }
  }

  // Rematch any FloLabs booking confirmations that arrived BEFORE the
  // invoice was paid. The classic manual-invoice pattern is: client
  // books on Acuity → FloLabs forwards the confirmation → Jenna bills
  // in Stripe days later → invoice gets paid. The matcher ran at
  // FloLabs-ingest time when the orders row didn't exist yet, so the
  // booking_event landed in needs_review/no_match with a 0-score
  // candidate list. Now that we've just created the orders row (or
  // the parent order is updated on an amendment), stuck events for
  // the same email can suddenly auto-assign on a 100pt email match.
  // Non-blocking — matcher failures must not fail the webhook.
  try {
    const { data: acct } = await supabase
      .from("accounts")
      .select("email")
      .eq("id", row.account_id)
      .maybeSingle();
    const email = (acct as { email: string | null } | null)?.email ?? null;
    if (email) {
      const { rematchBookingEventsForEmail } = await import(
        "@/lib/calendar/rematch-booking-event"
      );
      const results = await rematchBookingEventsForEmail(supabase, email);
      const flipped = results.filter(
        (r) => r.result.resolution === "auto_assigned",
      );
      if (flipped.length > 0) {
        console.log(
          `[stripe-webhook] invoice ${row.invoice_number}: auto-assigned ${flipped.length} stuck FloLabs booking_event(s) for ${email}`,
        );
      }
    }
  } catch (err) {
    console.error(
      `[stripe-webhook] booking rematch after ${row.invoice_number} paid failed:`,
      err,
    );
  }

  // Audit log.
  await supabase
    .from("analytics_events")
    .insert({
      event_type: "invoice_paid",
      event_data: {
        invoice_id: row.id,
        invoice_number: row.invoice_number,
        invoice_type: row.invoice_type,
        amount_cad: row.total_cad,
        stripe_payment_intent_id: paymentIntentId,
      },
      account_id: row.account_id,
    })
    .then(({ error }) => {
      if (error)
        console.warn(
          "[stripe-webhook] invoice_paid audit insert failed:",
          error.message,
        );
    });

  console.log(`[stripe-webhook] invoice ${row.invoice_number} marked paid`);
}

/**
 * Fired when an admin (or a Stripe operator) voids an invoice we sent.
 * 'invoice.marked_uncollectible' takes the same code path — both mean
 * the invoice will not be paid.
 *
 * Per the spec: leave any unpaid order_lines in place. Admin manually
 * removes them if desired.
 */
async function handleInvoiceVoided(stripeInvoice: Stripe.Invoice) {
  if (!stripeInvoice.id) return;
  const supabase = createServiceRoleClient();

  const { data: rowRaw } = await supabase
    .from("invoices")
    .select("id, invoice_number, account_id, total_cad, status, invoice_type")
    .eq("stripe_invoice_id", stripeInvoice.id)
    .maybeSingle();
  const row = rowRaw as {
    id: string;
    invoice_number: string;
    account_id: string;
    total_cad: number;
    status: "draft" | "sent" | "paid" | "void";
    invoice_type: string;
  } | null;
  if (!row) {
    console.warn(
      `[stripe-webhook] invoice.voided for unknown stripe_invoice_id ${stripeInvoice.id}`,
    );
    return;
  }
  if (row.status === "void") return; // idempotent
  if (row.status === "paid") {
    console.warn(
      `[stripe-webhook] cannot void already-paid invoice ${row.invoice_number}`,
    );
    return;
  }

  await supabase
    .from("invoices")
    .update({
      status: "void",
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);

  await supabase
    .from("analytics_events")
    .insert({
      event_type: "invoice_voided",
      event_data: {
        invoice_id: row.id,
        invoice_number: row.invoice_number,
        invoice_type: row.invoice_type,
        amount_cad: row.total_cad,
      },
      account_id: row.account_id,
    })
    .then(({ error }) => {
      if (error)
        console.warn(
          "[stripe-webhook] invoice_voided audit insert failed:",
          error.message,
        );
    });

  console.log(`[stripe-webhook] invoice ${row.invoice_number} marked void`);
}
