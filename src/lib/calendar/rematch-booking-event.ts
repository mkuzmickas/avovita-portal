import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  findCandidateOrders,
  shouldAutoAssign,
} from "./find-candidates";
import { parseFloLabsEmail } from "./parse-flolabs-email";

/**
 * Re-runs the FloLabs-booking matcher against a single booking_events
 * row. Shared between:
 *
 *   • POST /api/admin/bookings/rematch — admin-clicks-a-button path on
 *     the review queue.
 *   • handleInvoicePaid in the Stripe webhook — auto-called whenever a
 *     manual invoice is paid and mirrors to a new orders row, so any
 *     outstanding FloLabs confirmation that arrived BEFORE the invoice
 *     was paid (and therefore scored 0 against a non-existent order)
 *     gets fresh candidates without Jenna having to notice.
 *
 * Re-parses the stored raw_email with the current parser so parser
 * upgrades retroactively fix stuck rows. If raw_email is missing
 * (legacy), falls back to the stored parsed_* fields.
 *
 * Returns the fields updated on the booking_events row so the caller
 * can decide whether to log an interesting transition.
 */
export interface RematchResult {
  candidatesFound: number;
  topScore: number;
  resolution: "auto_assigned" | "needs_review" | "no_match";
  matchedOrderId: string | null;
  reparsed: boolean;
  appointmentAt: string | null;
}

export async function rematchBookingEvent(
  service: SupabaseClient,
  bookingEventId: string,
): Promise<RematchResult | null> {
  const { data: eventRow, error: fetchErr } = await service
    .from("booking_events")
    .select(
      "id, raw_email, parsed_client_name, parsed_client_email, parsed_client_phone, parsed_appointment_at, parsed_address, parse_warnings",
    )
    .eq("id", bookingEventId)
    .single();
  if (fetchErr || !eventRow) return null;

  const rawEmail = (eventRow.raw_email as string | null) ?? null;
  const parsed = rawEmail
    ? parseFloLabsEmail(rawEmail)
    : {
        clientName: eventRow.parsed_client_name as string | null,
        clientEmail: eventRow.parsed_client_email as string | null,
        clientPhone: eventRow.parsed_client_phone as string | null,
        address: eventRow.parsed_address as string | null,
        appointmentAtISO: eventRow.parsed_appointment_at as string | null,
        rawSubjectLine: null,
        warnings: (eventRow.parse_warnings as string[]) ?? [],
      };

  const candidates = await findCandidateOrders(service, parsed);
  const autoAssign =
    parsed.appointmentAtISO && shouldAutoAssign(candidates);

  let resolution: "auto_assigned" | "needs_review" | "no_match" =
    candidates.length === 0 ? "no_match" : "needs_review";
  let matchedOrderId: string | null = null;
  let matchScore: number | null = null;
  let matchedBy: string[] = [];

  if (autoAssign && candidates.length > 0 && parsed.appointmentAtISO) {
    const top = candidates[0];
    const start = new Date(parsed.appointmentAtISO);
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    const { error: updateErr } = await service
      .from("orders")
      .update({
        appointment_at: start.toISOString(),
        appointment_end_at: end.toISOString(),
        appointment_date: start.toISOString().slice(0, 10),
      })
      .eq("id", top.orderId);
    if (!updateErr) {
      resolution = "auto_assigned";
      matchedOrderId = top.orderId;
      matchScore = top.matchScore;
      matchedBy = top.matchedBy;
    }
  }

  await service
    .from("booking_events")
    .update({
      parsed_client_name: parsed.clientName,
      parsed_client_email: parsed.clientEmail,
      parsed_client_phone: parsed.clientPhone,
      parsed_appointment_at: parsed.appointmentAtISO,
      parsed_address: parsed.address,
      parse_warnings: parsed.warnings,
      candidate_snapshot: candidates.slice(0, 8),
      resolution,
      matched_order_id: matchedOrderId,
      match_score: matchScore,
      match_matched_by: matchedBy,
    })
    .eq("id", bookingEventId);

  return {
    candidatesFound: candidates.length,
    topScore: candidates[0]?.matchScore ?? 0,
    resolution,
    matchedOrderId,
    reparsed: !!rawEmail,
    appointmentAt: parsed.appointmentAtISO,
  };
}

/**
 * Find all outstanding (needs_review or no_match) booking_events that
 * look like they belong to a given email and rematch each. Used by the
 * invoice-paid handler to close the race where a FloLabs confirmation
 * arrives BEFORE its matching orders row exists — the classic
 * manual-invoice pattern where Jenna bills the client in Stripe after
 * the appointment is already booked.
 *
 * Case-insensitive email comparison. Returns the list of rematched
 * booking-event ids so the caller can log which ones flipped.
 */
export async function rematchBookingEventsForEmail(
  service: SupabaseClient,
  email: string,
): Promise<{ bookingEventId: string; result: RematchResult }[]> {
  if (!email) return [];
  const normalised = email.trim().toLowerCase();
  const { data: stuck } = await service
    .from("booking_events")
    .select("id")
    .in("resolution", ["needs_review", "no_match"])
    .ilike("parsed_client_email", normalised);
  const rows = (stuck as { id: string }[] | null) ?? [];
  const results: { bookingEventId: string; result: RematchResult }[] = [];
  for (const row of rows) {
    const result = await rematchBookingEvent(service, row.id);
    if (result) results.push({ bookingEventId: row.id, result });
  }
  return results;
}
