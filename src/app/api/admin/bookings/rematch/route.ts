import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { rematchBookingEvent } from "@/lib/calendar/rematch-booking-event";
import type { Account } from "@/types/database";

export const runtime = "nodejs";

/**
 * POST /api/admin/bookings/rematch
 *
 * (1) Re-parses the stored raw_email with the current parser (fixes
 *     rows ingested before a parser upgrade — e.g. Oct 2026 CST tz
 *     support means every pre-Oct-20 CST booking_event has a null
 *     parsed_appointment_at that re-parsing recovers).
 * (2) Re-runs the matcher against the fresh parse.
 * (3) If the matcher now auto-assigns, stamps appointment_at on the
 *     matched order and flips the booking_event row to auto_assigned.
 *     Otherwise refreshes the candidate list so Jenna can pick from
 *     the UI.
 *
 * Admin-only.
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }
  const { data: account } = (await supabase
    .from("accounts")
    .select("role")
    .eq("id", user.id)
    .single()) as { data: Pick<Account, "role"> | null };
  if (account?.role !== "admin") {
    return NextResponse.json({ error: "Admin only." }, { status: 403 });
  }

  let body: { bookingEventId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }
  if (!body.bookingEventId) {
    return NextResponse.json(
      { error: "bookingEventId required." },
      { status: 400 },
    );
  }

  const service = createServiceRoleClient();
  const result = await rematchBookingEvent(service, body.bookingEventId);
  if (!result) {
    return NextResponse.json(
      { error: "Booking event not found." },
      { status: 404 },
    );
  }

  return NextResponse.json({
    ok: true,
    candidates_found: result.candidatesFound,
    top_score: result.topScore,
    resolution: result.resolution,
    reparsed: result.reparsed,
    appointment_at: result.appointmentAt,
  });
}
