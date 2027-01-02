/**
 * Emails sent after a successful consult / OligoScan booking.
 *
 * Two templates here so webhook code stays tight:
 *   - renderClientConsultConfirmation + subject — the booker's receipt
 *   - renderJennaConsultNotification + subject — Jenna's heads-up
 *
 * Styling intentionally matches the existing order-confirmation email
 * (ivory panel, forest heading, gold divider). Body copy is deliberately
 * different per delivery mode (in-person vs virtual).
 */

import type { ConsultProductSlug } from "@/lib/consults/products";

const IN_PERSON_ADDRESS = "204 Cougartown Close SW, Calgary, AB T3H 0B2";
const IN_PERSON_MAP_URL =
  "https://www.google.com/maps/search/?api=1&query=204+Cougartown+Close+SW+Calgary+AB+T3H+0B2";

function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatWhen(appointmentIso: string): string {
  return new Date(appointmentIso).toLocaleString("en-CA", {
    timeZone: "America/Edmonton",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatTimeRange(startIso: string, endIso: string): string {
  const start = new Date(startIso).toLocaleString("en-CA", {
    timeZone: "America/Edmonton",
    hour: "numeric",
    minute: "2-digit",
  });
  const end = new Date(endIso).toLocaleString("en-CA", {
    timeZone: "America/Edmonton",
    hour: "numeric",
    minute: "2-digit",
  });
  return `${start} — ${end} ABT`;
}

// ─── Client confirmation ──────────────────────────────────────────────

export interface ClientConsultConfirmationProps {
  firstName: string;
  productSlug: ConsultProductSlug;
  productName: string;
  appointmentStartIso: string;
  appointmentEndIso: string;
  totalCad: number;
  gstCad: number;
  delivery: "in_person" | "virtual";
  /** Populated for virtual consults when Zoom auto-creation succeeded.
   *  NULL means fall back to "link to follow" copy. */
  zoomJoinUrl: string | null;
}

export function clientConsultConfirmationSubject(
  productName: string,
  appointmentStartIso: string,
): string {
  const dayLabel = new Date(appointmentStartIso).toLocaleDateString("en-CA", {
    timeZone: "America/Edmonton",
    weekday: "long",
    month: "short",
    day: "numeric",
  });
  return `${productName} confirmed — ${dayLabel}`;
}

export function renderClientConsultConfirmation(
  props: ClientConsultConfirmationProps,
): string {
  const {
    firstName,
    productName,
    appointmentStartIso,
    appointmentEndIso,
    totalCad,
    gstCad,
    delivery,
    zoomJoinUrl,
  } = props;

  const nameLine = escapeHtml(firstName.trim() || "there");
  const when = formatWhen(appointmentStartIso);
  const range = formatTimeRange(appointmentStartIso, appointmentEndIso);
  const subtotal = totalCad - gstCad;

  const locationBlock =
    delivery === "in_person"
      ? `
      <tr>
        <td style="padding:14px 20px;">
          <div style="font-size:11px;letter-spacing:0.08em;color:#6ab04c;text-transform:uppercase;margin-bottom:6px;">Where</div>
          <div style="font-size:14px;color:#ffffff;font-weight:600;">${escapeHtml(IN_PERSON_ADDRESS)}</div>
          <div style="margin-top:8px;">
            <a href="${IN_PERSON_MAP_URL}" style="display:inline-block;font-size:13px;color:#c4973a;text-decoration:underline;">Open in Google Maps</a>
          </div>
        </td>
      </tr>`
      : `
      <tr>
        <td style="padding:14px 20px;">
          <div style="font-size:11px;letter-spacing:0.08em;color:#6ab04c;text-transform:uppercase;margin-bottom:6px;">How to join</div>
          ${
            zoomJoinUrl
              ? `<div style="font-size:14px;color:#ffffff;">Click the Zoom link a few minutes before your appointment — no account needed to join.</div>
          <div style="margin-top:10px;">
            <a href="${escapeHtml(zoomJoinUrl)}" style="display:inline-block;background:#c4973a;color:#0a1a0d;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:700;text-decoration:none;">Join Zoom consult</a>
          </div>
          <div style="margin-top:8px;font-size:11px;color:#8dc63f;word-break:break-all;">${escapeHtml(zoomJoinUrl)}</div>`
              : `<div style="font-size:14px;color:#ffffff;">Jenna will send the Zoom link in a separate email before your appointment. No Zoom account needed to join.</div>`
          }
        </td>
      </tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(clientConsultConfirmationSubject(productName, appointmentStartIso))}</title>
</head>
<body style="margin:0;background:#f7f6f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0a1a0d;">
<div style="max-width:620px;margin:0 auto;padding:24px 16px 48px;">
  <div style="background:#092819;border-radius:12px 12px 0 0;padding:26px 24px;">
    <div style="font-size:11px;letter-spacing:0.08em;color:#8dc63f;text-transform:uppercase;font-weight:700;">AvoVita · Calgary</div>
    <div style="font-size:22px;color:#c4973a;font-weight:700;margin-top:6px;">${escapeHtml(productName)} confirmed</div>
  </div>
  <div style="background:#0f2614;color:#ffffff;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
      <tr>
        <td style="padding:20px 20px 4px;">
          <div style="font-size:14px;line-height:1.5;">Hi ${nameLine},</div>
          <div style="font-size:14px;line-height:1.55;margin-top:8px;">You're booked in with Jenna. Everything you need for the appointment is below. Reply to this email or text <strong>1 (855) 286-8482</strong> if something changes.</div>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 20px;border-top:1px solid #1a3d22;">
          <div style="font-size:11px;letter-spacing:0.08em;color:#6ab04c;text-transform:uppercase;margin-bottom:6px;">When</div>
          <div style="font-size:16px;color:#ffffff;font-weight:600;">${escapeHtml(when)}</div>
          <div style="font-size:12px;color:#8dc63f;margin-top:4px;">${escapeHtml(range)}</div>
        </td>
      </tr>
      ${locationBlock}
      <tr>
        <td style="padding:14px 20px;border-top:1px solid #1a3d22;">
          <div style="font-size:11px;letter-spacing:0.08em;color:#6ab04c;text-transform:uppercase;margin-bottom:6px;">Receipt</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;color:#e8d5a3;">
            <tr><td style="padding:2px 0;">${escapeHtml(productName)}</td><td style="padding:2px 0;text-align:right;">$${subtotal.toFixed(2)}</td></tr>
            <tr><td style="padding:2px 0;">GST (5%)</td><td style="padding:2px 0;text-align:right;">$${gstCad.toFixed(2)}</td></tr>
            <tr><td style="padding:6px 0 2px;border-top:1px solid #1a3d22;color:#ffffff;font-weight:600;">Total</td><td style="padding:6px 0 2px;border-top:1px solid #1a3d22;text-align:right;color:#ffffff;font-weight:600;">$${totalCad.toFixed(2)}</td></tr>
          </table>
          <div style="font-size:11px;color:#6ab04c;margin-top:8px;">Your card receipt was sent separately by Stripe.</div>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 20px 22px;border-top:1px solid #1a3d22;">
          <div style="font-size:11px;letter-spacing:0.08em;color:#6ab04c;text-transform:uppercase;margin-bottom:6px;">Need to reschedule?</div>
          <div style="font-size:13px;color:#e8d5a3;">Email <a href="mailto:jenna@avovita.ca" style="color:#c4973a;">jenna@avovita.ca</a> or call 1 (855) 286-8482. If you cancel with less than 24 hours' notice we can't always refill the slot, but we'll always work with you.</div>
        </td>
      </tr>
    </table>
  </div>
  <div style="background:#0a1a0d;color:#8dc63f;border-radius:0 0 12px 12px;padding:14px 20px;font-size:11px;">
    AvoVita · 2490409 Alberta Ltd. · Private lab testing &amp; consults in Calgary
  </div>
</div>
</body>
</html>`;
}

// ─── Jenna notification ───────────────────────────────────────────────

export interface JennaConsultNotificationProps {
  clientName: string;
  clientEmail: string;
  clientPhone: string | null;
  productName: string;
  appointmentStartIso: string;
  appointmentEndIso: string;
  delivery: "in_person" | "virtual";
  zoomJoinUrl: string | null;
  adminLinkUrl: string;
  totalCad: number;
  smsOptIn: boolean;
}

export function jennaConsultNotificationSubject(
  productName: string,
  clientName: string,
  appointmentStartIso: string,
): string {
  const dayLabel = new Date(appointmentStartIso).toLocaleDateString("en-CA", {
    timeZone: "America/Edmonton",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const timeLabel = new Date(appointmentStartIso).toLocaleTimeString("en-CA", {
    timeZone: "America/Edmonton",
    hour: "numeric",
    minute: "2-digit",
  });
  return `New booking — ${clientName} · ${productName} · ${dayLabel} ${timeLabel}`;
}

export function renderJennaConsultNotification(
  props: JennaConsultNotificationProps,
): string {
  const when = formatWhen(props.appointmentStartIso);
  const range = formatTimeRange(
    props.appointmentStartIso,
    props.appointmentEndIso,
  );
  const deliveryLabel =
    props.delivery === "virtual"
      ? "Virtual (Zoom)"
      : `In person — ${IN_PERSON_ADDRESS}`;
  const phoneBlock = props.clientPhone
    ? `<tr><td style="padding:2px 12px 2px 0;color:#6ab04c;font-size:11px;">Phone</td><td style="padding:2px 0;color:#ffffff;">${escapeHtml(props.clientPhone)}</td></tr>`
    : "";
  const smsLine = props.smsOptIn
    ? "Client opted in to an SMS reminder 2 hours before."
    : "Client opted OUT of the SMS reminder — email only.";

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /></head>
<body style="margin:0;background:#f7f6f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0a1a0d;">
<div style="max-width:560px;margin:0 auto;padding:24px 16px 48px;">
  <div style="background:#092819;border-radius:12px 12px 0 0;padding:20px 22px;">
    <div style="font-size:11px;letter-spacing:0.08em;color:#8dc63f;text-transform:uppercase;font-weight:700;">New booking</div>
    <div style="font-size:18px;color:#c4973a;font-weight:700;margin-top:4px;">${escapeHtml(props.productName)}</div>
    <div style="font-size:13px;color:#e8d5a3;margin-top:4px;">${escapeHtml(when)}</div>
    <div style="font-size:12px;color:#8dc63f;">${escapeHtml(range)}</div>
  </div>
  <div style="background:#0f2614;color:#ffffff;padding:18px 22px;">
    <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;">
      <tr><td style="padding:2px 12px 2px 0;color:#6ab04c;font-size:11px;">Client</td><td style="padding:2px 0;color:#ffffff;font-weight:600;">${escapeHtml(props.clientName)}</td></tr>
      <tr><td style="padding:2px 12px 2px 0;color:#6ab04c;font-size:11px;">Email</td><td style="padding:2px 0;color:#ffffff;">${escapeHtml(props.clientEmail)}</td></tr>
      ${phoneBlock}
      <tr><td style="padding:2px 12px 2px 0;color:#6ab04c;font-size:11px;">Mode</td><td style="padding:2px 0;color:#ffffff;">${escapeHtml(deliveryLabel)}</td></tr>
      <tr><td style="padding:2px 12px 2px 0;color:#6ab04c;font-size:11px;">Paid</td><td style="padding:2px 0;color:#ffffff;">$${props.totalCad.toFixed(2)} (incl. GST)</td></tr>
    </table>
    ${
      props.delivery === "virtual"
        ? `<div style="margin-top:14px;padding-top:12px;border-top:1px solid #1a3d22;font-size:12px;color:#8dc63f;">${props.zoomJoinUrl ? "Zoom meeting auto-created. Client got the join link in their confirmation." : "<strong style=\"color:#e05252;\">Heads up:</strong> Zoom auto-creation failed — send the client a join link manually."}</div>`
        : ""
    }
    <div style="margin-top:10px;font-size:11px;color:#8dc63f;">${escapeHtml(smsLine)}</div>
    <div style="margin-top:18px;">
      <a href="${escapeHtml(props.adminLinkUrl)}" style="display:inline-block;background:#c4973a;color:#0a1a0d;padding:10px 18px;border-radius:8px;font-size:13px;font-weight:700;text-decoration:none;">Open in Jenna Consults</a>
    </div>
  </div>
  <div style="background:#0a1a0d;color:#8dc63f;border-radius:0 0 12px 12px;padding:10px 22px;font-size:11px;">
    AvoVita admin notification · portal.avovita.ca
  </div>
</div>
</body>
</html>`;
}
