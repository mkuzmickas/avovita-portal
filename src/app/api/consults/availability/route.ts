import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { buildAvailableSlots, type ExistingBooking } from "@/lib/consults/availability";
import {
  CONSULT_PRODUCTS,
  type ConsultProductSlug,
} from "@/lib/consults/products";
import type {
  ConsultAvailabilityOverride,
  ConsultAvailabilityRule,
  ConsultSlotHold,
  ConsultWeekdaySetting,
} from "@/types/consults";

/**
 * GET /api/consults/availability?product=<slug>&from=<YYYY-MM-DD>&to=<YYYY-MM-DD>
 *
 * Returns offerable slots for the requested product in the given date
 * range (Calgary local). "from" defaults to today, "to" defaults to
 * today + 28 days.
 *
 * All four availability sources (rules, weekday settings, overrides,
 * existing bookings, active holds) are loaded with the service-role
 * client — this endpoint is public, so it cannot rely on RLS.
 */
export const dynamic = "force-dynamic";

const DEFAULT_WINDOW_DAYS = 28;
const MAX_WINDOW_DAYS = 60;

function parseDate(s: string | null): string | null {
  if (!s) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function todayCalgaryIso(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Edmonton" });
}

function addDaysIso(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const productParam = url.searchParams.get("product");
  if (!productParam || !(productParam in CONSULT_PRODUCTS)) {
    return NextResponse.json(
      { error: "Unknown or missing product" },
      { status: 400 },
    );
  }
  const productSlug = productParam as ConsultProductSlug;

  const today = todayCalgaryIso();
  const from = parseDate(url.searchParams.get("from")) ?? today;
  const requestedTo = parseDate(url.searchParams.get("to"));
  const defaultTo = addDaysIso(from, DEFAULT_WINDOW_DAYS);
  let to = requestedTo ?? defaultTo;

  // Clamp to MAX_WINDOW_DAYS so a buggy client can't demand a year.
  const maxTo = addDaysIso(from, MAX_WINDOW_DAYS);
  if (to > maxTo) to = maxTo;
  if (to < from) to = from;

  const service = createServiceRoleClient();

  // Load all four sources in parallel. Dates on orders are queried as
  // a TZ window so DST doesn't silently clip the edges.
  const windowStartUtc = new Date(`${from}T00:00:00-07:00`).toISOString();
  const windowEndUtc = new Date(`${to}T23:59:59-06:00`).toISOString();

  const [rulesRes, settingsRes, overridesRes, bookingsRes, holdsRes] =
    await Promise.all([
      service
        .from("consult_availability_rules")
        .select("*")
        .eq("active", true),
      service.from("consult_weekday_settings").select("*"),
      service
        .from("consult_availability_overrides")
        .select("*")
        .eq("active", true)
        .gte("date", from)
        .lte("date", to),
      service
        .from("orders")
        .select("appointment_at, appointment_end_at, status")
        .in("collection_mode", ["consult", "consult_virtual", "oligoscan"])
        .not("appointment_at", "is", null)
        .gte("appointment_at", windowStartUtc)
        .lte("appointment_at", windowEndUtc),
      service
        .from("consult_slot_holds")
        .select("*")
        .is("consumed_at", null)
        .gte("expires_at", new Date().toISOString())
        .gte("appointment_at", windowStartUtc)
        .lte("appointment_at", windowEndUtc),
    ]);

  for (const res of [rulesRes, settingsRes, overridesRes, bookingsRes, holdsRes]) {
    if (res.error) {
      console.error("[consults/availability] supabase error", res.error);
      return NextResponse.json(
        { error: "Failed to load availability" },
        { status: 500 },
      );
    }
  }

  const slots = buildAvailableSlots({
    productSlug,
    fromDate: from,
    toDate: to,
    rules: (rulesRes.data ?? []) as unknown as ConsultAvailabilityRule[],
    weekdaySettings: (settingsRes.data ?? []) as unknown as ConsultWeekdaySetting[],
    overrides: (overridesRes.data ?? []) as unknown as ConsultAvailabilityOverride[],
    existingBookings: (bookingsRes.data ?? []) as unknown as ExistingBooking[],
    activeHolds: (holdsRes.data ?? []) as unknown as ConsultSlotHold[],
  });

  return NextResponse.json({
    product: {
      slug: productSlug,
      name: CONSULT_PRODUCTS[productSlug].name,
      price_cad: CONSULT_PRODUCTS[productSlug].price_cad,
      duration_minutes: CONSULT_PRODUCTS[productSlug].duration_minutes,
    },
    from,
    to,
    slots,
  });
}
