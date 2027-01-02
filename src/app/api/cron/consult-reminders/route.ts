import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { resend } from "@/lib/resend";
import { twilioClient, TWILIO_FROM } from "@/lib/twilio";
import { logNotification } from "@/lib/notifications";
import { CONSULT_PRODUCTS } from "@/lib/consults/products";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/cron/consult-reminders
 *
 * Vercel Cron every 15 minutes. Finds consult / OligoScan orders whose
 * appointment_at lands ~2 hours from now and that haven't had a
 * reminder sent yet. Fires:
 *   - Email reminder to the booker (Zoom link for virtual; map link
 *     + address for in-person)
 *   - SMS via Twilio when the client opted in AND has a phone
 *
 * Stamps reminder_sent_at = now() after either channel succeeds, so
 * the same appointment never reminds twice.
 *
 * Reminder window: [now + 1h45m, now + 2h15m]. That gives the cron a
 * 30-minute envelope on a 15-minute cadence — every appointment gets
 * at most two cron passes in its window, and reminder_sent_at gates
 * the second one.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createServiceRoleClient();

  const now = Date.now();
  const lowerMs = now + 105 * 60_000; // +1h45m
  const upperMs = now + 135 * 60_000; // +2h15m

  const { data: ordersRaw, error: queryErr } = await supabase
    .from("orders")
    .select(
      `
      id, account_id, appointment_at, appointment_end_at, collection_mode,
      zoom_join_url, sms_reminders_opted_in, reminder_sent_at,
      account:accounts ( email ),
      order_lines (
        profile:patient_profiles ( first_name, last_name, phone, is_primary )
      )
    `,
    )
    .in("collection_mode", ["consult", "consult_virtual", "oligoscan"])
    .is("reminder_sent_at", null)
    .not("appointment_at", "is", null)
    .gte("appointment_at", new Date(lowerMs).toISOString())
    .lte("appointment_at", new Date(upperMs).toISOString());

  if (queryErr) {
    console.error("[cron/consult-reminders] query error", queryErr);
    return NextResponse.json({ error: queryErr.message }, { status: 500 });
  }

  type Row = {
    id: string;
    account_id: string;
    appointment_at: string;
    appointment_end_at: string | null;
    collection_mode: string;
    zoom_join_url: string | null;
    sms_reminders_opted_in: boolean;
    reminder_sent_at: string | null;
    account: { email: string | null } | null;
    order_lines: Array<{
      profile: {
        first_name: string | null;
        last_name: string | null;
        phone: string | null;
        is_primary: boolean | null;
      } | null;
    }>;
  };

  const rows = (ordersRaw ?? []) as unknown as Row[];
  const results: Array<{
    order_id: string;
    email: string | null;
    sms: "sent" | "skipped" | "failed";
    emailStatus: "sent" | "skipped" | "failed";
  }> = [];

  for (const row of rows) {
    const profiles = (row.order_lines ?? [])
      .map((l) => l.profile)
      .filter((p): p is NonNullable<typeof p> => p != null);
    const primary = profiles.find((p) => p.is_primary) ?? profiles[0] ?? null;
    const firstName = (primary?.first_name ?? "").trim() || "there";
    const phone = (primary?.phone ?? "").trim() || null;
    const email = row.account?.email?.trim().toLowerCase() ?? null;

    const product =
      CONSULT_PRODUCTS[row.collection_mode as keyof typeof CONSULT_PRODUCTS];
    const productName = product?.name ?? "your consult";
    const isVirtual = row.collection_mode === "consult_virtual";

    const timeLabel = new Date(row.appointment_at).toLocaleString("en-CA", {
      timeZone: "America/Edmonton",
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    });

    let emailStatus: "sent" | "skipped" | "failed" = "skipped";
    if (email) {
      try {
        await resend.emails.send({
          from: process.env.RESEND_FROM_ORDERS!,
          to: email,
          subject: `Reminder — ${productName} in 2 hours (${timeLabel})`,
          html: renderReminderEmail({
            firstName,
            productName,
            appointmentIso: row.appointment_at,
            isVirtual,
            zoomJoinUrl: row.zoom_join_url,
          }),
        });
        await logNotification(supabase, {
          channel: "email",
          template: "consult_2h_reminder",
          recipient: email,
          status: "sent",
          account_id: row.account_id,
          order_id: row.id,
        });
        emailStatus = "sent";
      } catch (err) {
        console.error(`[cron/consult-reminders] email failed ${row.id}`, err);
        emailStatus = "failed";
      }
    }

    let smsStatus: "sent" | "skipped" | "failed" = "skipped";
    if (row.sms_reminders_opted_in && phone && twilioClient && TWILIO_FROM) {
      try {
        await twilioClient.messages.create({
          from: TWILIO_FROM,
          to: phone,
          body: buildReminderSms({
            firstName,
            productName,
            appointmentIso: row.appointment_at,
            isVirtual,
            zoomJoinUrl: row.zoom_join_url,
          }),
        });
        await logNotification(supabase, {
          channel: "sms",
          template: "consult_2h_reminder",
          recipient: phone,
          status: "sent",
          account_id: row.account_id,
          order_id: row.id,
        });
        smsStatus = "sent";
      } catch (err) {
        console.error(`[cron/consult-reminders] sms failed ${row.id}`, err);
        smsStatus = "failed";
      }
    }

    // Only stamp reminder_sent_at if at least one channel reached the
    // client. A total failure leaves the row eligible for the next
    // cron pass — we'd rather send a second reminder than silently
    // swallow the notification.
    if (emailStatus === "sent" || smsStatus === "sent") {
      await supabase
        .from("orders")
        .update({ reminder_sent_at: new Date().toISOString() })
        .eq("id", row.id);
    }

    results.push({
      order_id: row.id,
      email,
      emailStatus,
      sms: smsStatus,
    });
  }

  return NextResponse.json({
    scanned: rows.length,
    results,
  });
}

// ─── Templates ────────────────────────────────────────────────────────

function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const IN_PERSON_ADDRESS = "204 Cougartown Close SW, Calgary AB T3H 0B2";
const IN_PERSON_MAP_URL =
  "https://www.google.com/maps/search/?api=1&query=204+Cougartown+Close+SW+Calgary+AB+T3H+0B2";

function renderReminderEmail(props: {
  firstName: string;
  productName: string;
  appointmentIso: string;
  isVirtual: boolean;
  zoomJoinUrl: string | null;
}): string {
  const when = new Date(props.appointmentIso).toLocaleString("en-CA", {
    timeZone: "America/Edmonton",
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const whereBlock = props.isVirtual
    ? props.zoomJoinUrl
      ? `<div style="margin-top:14px;"><a href="${escapeHtml(props.zoomJoinUrl)}" style="display:inline-block;background:#c4973a;color:#0a1a0d;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:700;text-decoration:none;">Join Zoom consult</a></div>
      <div style="margin-top:8px;font-size:11px;color:#8dc63f;word-break:break-all;">${escapeHtml(props.zoomJoinUrl)}</div>`
      : `<div style="margin-top:12px;font-size:13px;color:#ffffff;">Jenna will email your Zoom link shortly if you don't already have it — no Zoom account needed to join.</div>`
    : `<div style="margin-top:12px;font-size:13px;color:#ffffff;">${escapeHtml(IN_PERSON_ADDRESS)}</div>
      <div style="margin-top:8px;"><a href="${IN_PERSON_MAP_URL}" style="display:inline-block;background:#c4973a;color:#0a1a0d;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:700;text-decoration:none;">Open in Google Maps</a></div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /></head>
<body style="margin:0;background:#f7f6f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0a1a0d;">
<div style="max-width:560px;margin:0 auto;padding:24px 16px 48px;">
  <div style="background:#092819;border-radius:12px 12px 0 0;padding:22px 22px;">
    <div style="font-size:11px;letter-spacing:0.08em;color:#8dc63f;text-transform:uppercase;font-weight:700;">Reminder · In 2 hours</div>
    <div style="font-size:20px;color:#c4973a;font-weight:700;margin-top:4px;">${escapeHtml(props.productName)}</div>
  </div>
  <div style="background:#0f2614;color:#ffffff;padding:20px 22px;">
    <div style="font-size:14px;">Hi ${escapeHtml(props.firstName)},</div>
    <div style="font-size:14px;margin-top:8px;">Your appointment with Jenna is coming up:</div>
    <div style="font-size:16px;font-weight:600;margin-top:10px;">${escapeHtml(when)}</div>
    ${whereBlock}
    <div style="margin-top:18px;font-size:12px;color:#8dc63f;">Need to reach Jenna? <a href="mailto:jenna@avovita.ca" style="color:#c4973a;">jenna@avovita.ca</a> or 1 (855) 286-8482.</div>
  </div>
  <div style="background:#0a1a0d;color:#8dc63f;border-radius:0 0 12px 12px;padding:10px 22px;font-size:11px;">
    AvoVita · Calgary
  </div>
</div>
</body>
</html>`;
}

function buildReminderSms(props: {
  firstName: string;
  productName: string;
  appointmentIso: string;
  isVirtual: boolean;
  zoomJoinUrl: string | null;
}): string {
  const time = new Date(props.appointmentIso).toLocaleTimeString("en-CA", {
    timeZone: "America/Edmonton",
    hour: "numeric",
    minute: "2-digit",
  });
  const header = `AvoVita: reminder, your ${props.productName.toLowerCase()} with Jenna is at ${time} ABT.`;
  if (props.isVirtual) {
    return props.zoomJoinUrl
      ? `${header} Join Zoom: ${props.zoomJoinUrl}`
      : `${header} Jenna will email your Zoom link shortly.`;
  }
  return `${header} Address: 204 Cougartown Close SW, Calgary. Map: https://maps.google.com/?q=204+Cougartown+Close+SW+Calgary`;
}
