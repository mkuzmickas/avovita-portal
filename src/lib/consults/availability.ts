/**
 * Compute offerable consult slots for a product over a date range.
 *
 * Inputs (all pre-loaded by the caller; this function is pure):
 *   - product          — which consult product (sets duration)
 *   - fromDate / toDate — inclusive date window in Calgary local
 *   - rules            — weekly recurring slot starts
 *   - weekdaySettings  — per-weekday wrap time
 *   - overrides        — per-date block / add
 *   - existingBookings — orders with appointment_at in the window
 *   - activeHolds      — non-expired, non-consumed slot holds
 *
 * Output: AvailableSlot[] — every slot the caller can offer the client.
 *
 * Timezone: all comparisons happen in Calgary local (America/Edmonton).
 * Output `appointment_at` / `appointment_end_at` are full ISO strings
 * with the correct offset for that calendar date (handles DST).
 */
import {
  CONSULT_PRODUCTS,
  type ConsultProductSlug,
  type ConsultProduct,
} from "./products";
import type {
  AvailableSlot,
  ConsultAvailabilityOverride,
  ConsultAvailabilityRule,
  ConsultSlotHold,
  ConsultWeekdaySetting,
} from "@/types/consults";

export interface ExistingBooking {
  appointment_at: string;
  appointment_end_at: string | null;
  status: string;
}

export interface BuildSlotsInput {
  productSlug: ConsultProductSlug;
  fromDate: string; // YYYY-MM-DD, Calgary local
  toDate: string; // YYYY-MM-DD, Calgary local (inclusive)
  rules: ConsultAvailabilityRule[];
  weekdaySettings: ConsultWeekdaySetting[];
  overrides: ConsultAvailabilityOverride[];
  existingBookings: ExistingBooking[];
  activeHolds: ConsultSlotHold[];
  /** Override "now" for tests. Defaults to real now. */
  now?: Date;
  /** Minimum minutes between now and the slot start. Defaults to 120
   *  (clients can't book same-day 30 min out). */
  leadTimeMinutes?: number;
}

// 24-hour minimum lead time — no same-day bookings. Jenna needs a
// day of notice to prep and to be sure no surprise schedule conflicts.
const DEFAULT_LEAD_TIME_MINUTES = 60 * 24;

export function buildAvailableSlots(input: BuildSlotsInput): AvailableSlot[] {
  const product = CONSULT_PRODUCTS[input.productSlug];
  const now = input.now ?? new Date();
  const leadTime = input.leadTimeMinutes ?? DEFAULT_LEAD_TIME_MINUTES;
  const earliest = new Date(now.getTime() + leadTime * 60_000);

  const settingsByWeekday = new Map<number, ConsultWeekdaySetting>();
  for (const s of input.weekdaySettings) {
    settingsByWeekday.set(s.weekday, s);
  }

  const overridesByDate = new Map<string, ConsultAvailabilityOverride[]>();
  for (const o of input.overrides) {
    if (!o.active) continue;
    const list = overridesByDate.get(o.date) ?? [];
    list.push(o);
    overridesByDate.set(o.date, list);
  }

  const slots: AvailableSlot[] = [];
  const dates = iterateDates(input.fromDate, input.toDate);

  for (const date of dates) {
    const weekday = weekdayFor(date);
    const dayOverrides = overridesByDate.get(date) ?? [];

    // Collect candidate starts: weekly rules (if weekday not disabled)
    // + any one-off 'add' overrides for this date.
    const weekdaySetting = settingsByWeekday.get(weekday);
    const weekdayActive = weekdaySetting ? weekdaySetting.active : true;
    const hardEndTime = weekdaySetting?.hard_end_time ?? null;

    const candidateStarts: Array<{
      startTime: string;
      allowedProducts: ConsultProductSlug[];
    }> = [];

    if (weekdayActive) {
      for (const r of input.rules) {
        if (!r.active) continue;
        if (r.weekday !== weekday) continue;
        candidateStarts.push({
          startTime: normaliseTime(r.start_time),
          allowedProducts: r.allowed_products,
        });
      }
    }

    for (const o of dayOverrides) {
      if (o.kind !== "add") continue;
      if (!o.start_time) continue;
      candidateStarts.push({
        startTime: normaliseTime(o.start_time),
        allowedProducts: o.allowed_products ?? (["consult", "consult_virtual", "oligoscan"] as ConsultProductSlug[]),
      });
    }

    for (const candidate of candidateStarts) {
      if (!candidate.allowedProducts.includes(product.slug)) continue;

      const { startIso, endIso, endTime } = buildRange(
        date,
        candidate.startTime,
        product.duration_minutes,
      );

      // Hard wrap time enforcement (in Calgary local).
      if (hardEndTime && compareTime(endTime, normaliseTime(hardEndTime)) > 0) {
        continue;
      }

      const startDate = new Date(startIso);
      if (startDate.getTime() < earliest.getTime()) continue;

      // Whole-day + time-range blocks.
      if (isBlockedByOverride(dayOverrides, candidate.startTime, endTime)) {
        continue;
      }

      // Booked order conflicts.
      if (conflictsWithBookings(startIso, endIso, input.existingBookings)) {
        continue;
      }

      // Active hold conflicts.
      if (conflictsWithHolds(startIso, endIso, input.activeHolds, now)) {
        continue;
      }

      slots.push({
        date,
        time: candidate.startTime,
        appointment_at: startIso,
        appointment_end_at: endIso,
        product_slug: product.slug,
      });
    }
  }

  // Deterministic order: chronological.
  slots.sort((a, b) => a.appointment_at.localeCompare(b.appointment_at));
  return slots;
}

// ─── helpers ─────────────────────────────────────────────────────────

function iterateDates(fromDate: string, toDate: string): string[] {
  const out: string[] = [];
  let cur = new Date(`${fromDate}T12:00:00Z`);
  const end = new Date(`${toDate}T12:00:00Z`);
  while (cur.getTime() <= end.getTime()) {
    out.push(
      cur.toISOString().slice(0, 10),
    );
    cur = new Date(cur.getTime() + 24 * 60 * 60_000);
  }
  return out;
}

function weekdayFor(dateIso: string): number {
  // Use noon UTC so we're comfortably inside the Calgary calendar
  // date regardless of DST boundaries.
  const d = new Date(`${dateIso}T12:00:00Z`);
  // JS Date.getUTCDay() returns weekday of the UTC date. At noon UTC,
  // Calgary local is 5–6 am — same calendar day. Safe.
  return d.getUTCDay();
}

/** "HH:MM:SS" or "HH:MM" -> "HH:MM". */
function normaliseTime(t: string): string {
  return t.length >= 5 ? t.slice(0, 5) : t;
}

function compareTime(a: string, b: string): number {
  return a.localeCompare(b);
}

function buildRange(
  dateIso: string,
  startHhMm: string,
  durationMinutes: number,
): { startIso: string; endIso: string; endTime: string } {
  const [sh, sm] = startHhMm.split(":").map((n) => parseInt(n, 10));
  const [y, m, d] = dateIso.split("-").map((n) => parseInt(n, 10));
  const offset = calgaryOffsetFor(y, m, d);
  const startIso = `${dateIso}T${pad2(sh)}:${pad2(sm)}:00${offset}`;

  const startMs = new Date(startIso).getTime();
  const endMs = startMs + durationMinutes * 60_000;
  const endDate = new Date(endMs);

  // End time as Calgary local HH:MM for wrap-time comparison.
  const endTime = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Edmonton",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(endDate)
    .replace(/^24:/, "00:"); // guard against the "24:00" artefact some runtimes emit

  return {
    startIso,
    endIso: endDate.toISOString(),
    endTime,
  };
}

function calgaryOffsetFor(y: number, m: number, d: number): string {
  const probe = new Date(Date.UTC(y, m - 1, d, 12));
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Edmonton",
    timeZoneName: "longOffset",
  }).formatToParts(probe);
  const raw = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT-06:00";
  return raw.startsWith("GMT") ? raw.slice(3) : "-06:00";
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isBlockedByOverride(
  dayOverrides: ConsultAvailabilityOverride[],
  slotStart: string,
  slotEnd: string,
): boolean {
  for (const o of dayOverrides) {
    if (!o.active || o.kind !== "block") continue;
    // Whole-day block.
    if (!o.start_time && !o.end_time) return true;
    // Time-range block — check overlap.
    const bStart = o.start_time ? normaliseTime(o.start_time) : "00:00";
    const bEnd = o.end_time ? normaliseTime(o.end_time) : "23:59";
    if (rangesOverlap(slotStart, slotEnd, bStart, bEnd)) return true;
  }
  return false;
}

function rangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function conflictsWithBookings(
  slotStartIso: string,
  slotEndIso: string,
  bookings: ExistingBooking[],
): boolean {
  const slotStart = new Date(slotStartIso).getTime();
  const slotEnd = new Date(slotEndIso).getTime();
  for (const b of bookings) {
    if (b.status === "cancelled") continue;
    const bStart = new Date(b.appointment_at).getTime();
    const bEnd = b.appointment_end_at
      ? new Date(b.appointment_end_at).getTime()
      : bStart + 30 * 60_000; // default 30 min per Order.appointment_end_at contract
    if (slotStart < bEnd && bStart < slotEnd) return true;
  }
  return false;
}

function conflictsWithHolds(
  slotStartIso: string,
  slotEndIso: string,
  holds: ConsultSlotHold[],
  now: Date,
): boolean {
  const slotStart = new Date(slotStartIso).getTime();
  const slotEnd = new Date(slotEndIso).getTime();
  const nowMs = now.getTime();
  for (const h of holds) {
    if (h.consumed_at) continue;
    if (new Date(h.expires_at).getTime() <= nowMs) continue;
    const hStart = new Date(h.appointment_at).getTime();
    const hEnd = new Date(h.appointment_end_at).getTime();
    if (slotStart < hEnd && hStart < slotEnd) return true;
  }
  return false;
}

export function productForSlug(slug: ConsultProductSlug): ConsultProduct {
  return CONSULT_PRODUCTS[slug];
}
