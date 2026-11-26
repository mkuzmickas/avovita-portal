import "server-only";
import { resend } from "@/lib/resend";
import type { createServiceRoleClient } from "@/lib/supabase/server";

type ServiceClient = ReturnType<typeof createServiceRoleClient>;

export interface ManualInvoiceTestLine {
  test_id: string | null;
  quantity: number;
}

export interface ManualInvoiceBookingAlertInput {
  invoice_id: string;
  invoice_number: string;
  invoice_type: "products" | "order_amendment";
  account_id: string;
  profile_id: string | null;
  parent_order_id: string | null;
  created_order_id: string | null;
  total_cad: number;
  test_lines: ManualInvoiceTestLine[];
}

const RECIPIENTS = [
  "mike@avovita.ca",
  "jenna@avovita.ca",
  "info@flolabs.ca",
];

/**
 * Notifies Mike + Jenna + FloLabs when a manually-issued Stripe
 * invoice is paid AND it contains at least one test line. Manual
 * invoices never go through the checkout flow that fires the full
 * FloLabs requisition email, so without this alert a paid test on a
 * manual invoice would silently sit unbooked.
 *
 * This is deliberately NOT the full FloLabs requisition — manual
 * invoices don't carry appointment time, collection address, DOB or
 * biological sex, so a synthetic requisition would be misleading. The
 * alert's job is to prompt a booking; once the appointment is in
 * Acuity and matched to the order, the normal downstream flow still
 * handles the requisition.
 */
export async function sendManualInvoiceBookingAlert(
  supabase: ServiceClient,
  input: ManualInvoiceBookingAlertInput,
): Promise<void> {
  const testIds = [
    ...new Set(
      input.test_lines
        .map((l) => l.test_id)
        .filter((v): v is string => Boolean(v)),
    ),
  ];
  if (testIds.length === 0) return;

  const { data: testsRaw } = await supabase
    .from("tests")
    .select("id, name, sku")
    .in("id", testIds);
  type TestRow = { id: string; name: string; sku: string | null };
  const testMap = new Map<string, TestRow>();
  for (const t of (testsRaw ?? []) as TestRow[]) testMap.set(t.id, t);

  let clientName = "Unknown client";
  let clientPhone = "";
  let clientEmail = "";

  if (input.profile_id) {
    const { data: profRaw } = await supabase
      .from("patient_profiles")
      .select("first_name, last_name, phone")
      .eq("id", input.profile_id)
      .maybeSingle();
    const prof = profRaw as {
      first_name: string;
      last_name: string;
      phone: string | null;
    } | null;
    if (prof) {
      clientName = `${prof.first_name} ${prof.last_name}`;
      clientPhone = prof.phone ?? "";
    }
  }

  if (clientName === "Unknown client") {
    const { data: primaryRaw } = await supabase
      .from("patient_profiles")
      .select("first_name, last_name, phone")
      .eq("account_id", input.account_id)
      .eq("is_primary", true)
      .maybeSingle();
    const primary = primaryRaw as {
      first_name: string;
      last_name: string;
      phone: string | null;
    } | null;
    if (primary) {
      clientName = `${primary.first_name} ${primary.last_name}`;
      clientPhone = primary.phone ?? "";
    }
  }

  const { data: accRaw } = await supabase
    .from("accounts")
    .select("email")
    .eq("id", input.account_id)
    .maybeSingle();
  clientEmail = (accRaw as { email: string | null } | null)?.email ?? "";

  const testRows = input.test_lines
    .map((l) => {
      if (!l.test_id) return "";
      const t = testMap.get(l.test_id);
      if (!t) return "";
      const qty = l.quantity > 1 ? ` <span style="color:#6b7280;">× ${l.quantity}</span>` : "";
      const skuBit = t.sku
        ? ` <span style="font-family:monospace;font-size:11px;color:#6b7280;">${esc(t.sku)}</span>`
        : "";
      return `<li style="margin:0 0 6px;font-size:14px;color:#111827;">${esc(t.name)}${skuBit}${qty}</li>`;
    })
    .filter(Boolean)
    .join("");

  const contextLabel =
    input.invoice_type === "order_amendment"
      ? `Tests added to existing order #${(input.parent_order_id ?? "").slice(0, 8).toUpperCase()}`
      : "New paid invoice — not yet scheduled";

  const actionCopy =
    input.invoice_type === "order_amendment"
      ? "These tests were added to an existing order via a manual invoice. If the collection has not yet happened, add them to the FedEx shipment; if it has, book a return visit."
      : "This client paid via a manual invoice and does not yet have a booked collection appointment. Please schedule the visit through FloLabs. The full FloLabs requisition email (with specimen handling and shipping notes) will fire automatically once the Acuity booking is matched to the order.";

  const subject =
    input.invoice_type === "order_amendment"
      ? `AvoVita — Added tests on paid invoice ${input.invoice_number} (${clientName})`
      : `AvoVita — Paid invoice ${input.invoice_number} needs collection booking (${clientName})`;

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;">
  <tr><td style="background:#0f2614;padding:24px 32px;border-bottom:3px solid #c4973a;">
    <h1 style="margin:0;font-size:22px;color:#ffffff;font-family:Georgia,serif;">AvoVita <span style="color:#c4973a;">Wellness</span></h1>
    <p style="margin:6px 0 0;font-size:12px;color:#8dc63f;letter-spacing:0.05em;">MANUAL INVOICE — BOOKING REQUIRED</p>
  </td></tr>
  <tr><td style="padding:28px 32px;">
    <h2 style="margin:0 0 16px;font-size:18px;color:#111827;">${esc(contextLabel)}</h2>

    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;border-collapse:collapse;">
      <tr><td style="padding:6px 0;color:#6b7280;font-size:13px;border-bottom:1px solid #e5e7eb;">Invoice</td>
          <td style="padding:6px 0;color:#111827;font-size:13px;font-weight:600;text-align:right;border-bottom:1px solid #e5e7eb;">${esc(input.invoice_number)}</td></tr>
      <tr><td style="padding:6px 0;color:#6b7280;font-size:13px;border-bottom:1px solid #e5e7eb;">Amount</td>
          <td style="padding:6px 0;color:#c4973a;font-size:13px;font-weight:600;text-align:right;border-bottom:1px solid #e5e7eb;">$${input.total_cad.toFixed(2)} CAD</td></tr>
      <tr><td style="padding:6px 0;color:#6b7280;font-size:13px;border-bottom:1px solid #e5e7eb;">Client</td>
          <td style="padding:6px 0;color:#111827;font-size:13px;font-weight:600;text-align:right;border-bottom:1px solid #e5e7eb;">${esc(clientName)}</td></tr>
      ${
        clientEmail
          ? `<tr><td style="padding:6px 0;color:#6b7280;font-size:13px;border-bottom:1px solid #e5e7eb;">Email</td>
             <td style="padding:6px 0;color:#111827;font-size:13px;text-align:right;border-bottom:1px solid #e5e7eb;">${esc(clientEmail)}</td></tr>`
          : ""
      }
      ${
        clientPhone
          ? `<tr><td style="padding:6px 0;color:#6b7280;font-size:13px;border-bottom:1px solid #e5e7eb;">Phone</td>
             <td style="padding:6px 0;color:#111827;font-size:13px;text-align:right;border-bottom:1px solid #e5e7eb;">${esc(clientPhone)}</td></tr>`
          : ""
      }
    </table>

    <h3 style="margin:0 0 8px;font-size:14px;color:#111827;">Tests Paid For</h3>
    <ul style="margin:0 0 20px;padding:0 0 0 18px;">${testRows}</ul>

    <div style="padding:14px 16px;background:#fffbeb;border-left:4px solid #c4973a;border-radius:4px;margin-bottom:20px;">
      <p style="margin:0;font-size:13px;color:#78350f;line-height:1.55;">${esc(actionCopy)}</p>
    </div>

    <div style="text-align:center;">
      <a href="https://portal.avovita.ca/admin/invoices/${input.invoice_id}" style="display:inline-block;background:#c4973a;color:#0a1a0d;padding:12px 24px;text-decoration:none;border-radius:6px;font-weight:700;font-size:13px;">View Invoice in Admin</a>
    </div>
  </td></tr>
  <tr><td style="padding:14px 32px;background:#f9fafb;border-top:1px solid #e5e7eb;">
    <p style="margin:0;font-size:11px;color:#9ca3af;">
      Generated automatically by AvoVita portal on manual invoice payment.
      Do not reply to this email.
    </p>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;

  try {
    await resend.emails.send({
      from: process.env.RESEND_FROM_ORDERS!,
      to: RECIPIENTS,
      subject,
      html,
    });
    await supabase.from("notifications").insert({
      profile_id: input.profile_id,
      order_id: input.created_order_id ?? input.parent_order_id,
      result_id: null,
      channel: "email",
      template: "manual_invoice_booking_alert",
      recipient: RECIPIENTS.join(", "),
      status: "sent",
    });
    console.log(
      `[manual-invoice-alert] sent for invoice ${input.invoice_number} to ${RECIPIENTS.length} recipients`,
    );
  } catch (err) {
    console.error(
      `[manual-invoice-alert] failed for invoice ${input.invoice_number}:`,
      err,
    );
    await supabase.from("notifications").insert({
      profile_id: input.profile_id,
      order_id: input.created_order_id ?? input.parent_order_id,
      result_id: null,
      channel: "email",
      template: "manual_invoice_booking_alert",
      recipient: RECIPIENTS.join(", "),
      status: "failed",
      error_message: err instanceof Error ? err.message : String(err),
    });
  }
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
