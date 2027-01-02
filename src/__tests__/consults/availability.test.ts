/**
 * Consult slot-availability logic.
 *
 * Covers:
 *   - Weekly rule → date expansion in Calgary local (DST-safe)
 *   - Hard wrap time (Jenna's 14:30 pickup boundary)
 *   - 60 vs 90-minute product duration blocking neighbouring slots
 *   - Date-specific block / add overrides
 *   - Existing bookings eat their window + the duration beyond it
 *   - Slot holds behave like bookings until they expire
 *   - Lead-time filter (can't book 5 min from now)
 */

import { describe, expect, it } from "vitest";
import { buildAvailableSlots } from "@/lib/consults/availability";
import type {
  ConsultAvailabilityOverride,
  ConsultAvailabilityRule,
  ConsultSlotHold,
  ConsultWeekdaySetting,
} from "@/types/consults";
import type { ExistingBooking } from "@/lib/consults/availability";

const ALL_PRODUCTS = ["consult", "consult_virtual", "oligoscan"] as const;

function seedRules(): ConsultAvailabilityRule[] {
  const base = {
    id: "",
    allowed_products: [...ALL_PRODUCTS] as unknown as ConsultAvailabilityRule["allowed_products"],
    active: true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  return [
    // Tuesday
    { ...base, id: "r1", weekday: 2, start_time: "12:00" },
    { ...base, id: "r2", weekday: 2, start_time: "13:00" },
    // Thursday
    { ...base, id: "r3", weekday: 4, start_time: "10:00" },
    { ...base, id: "r4", weekday: 4, start_time: "11:00" },
    { ...base, id: "r5", weekday: 4, start_time: "13:00" },
  ];
}

function seedWeekdaySettings(): ConsultWeekdaySetting[] {
  return [
    {
      weekday: 2,
      hard_end_time: "14:30",
      active: true,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
    {
      weekday: 4,
      hard_end_time: "14:30",
      active: true,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
  ];
}

// A Tuesday well outside DST transitions.
const WINTER_TUE = "2027-01-05"; // Tuesday, MST (UTC-7)
// A Thursday in summer so we exercise MDT (UTC-6) too.
const SUMMER_THU = "2027-07-01"; // Thursday, MDT (UTC-6)

describe("buildAvailableSlots", () => {
  it("returns the seeded Tuesday slots for a 60-min consult", () => {
    const slots = buildAvailableSlots({
      productSlug: "consult",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [],
      existingBookings: [],
      activeHolds: [],
      now: new Date("2027-01-01T00:00:00Z"),
    });
    expect(slots.map((s) => s.time)).toEqual(["12:00", "13:00"]);
  });

  it("returns the seeded Thursday slots for a 60-min consult", () => {
    const slots = buildAvailableSlots({
      productSlug: "consult",
      fromDate: SUMMER_THU,
      toDate: SUMMER_THU,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [],
      existingBookings: [],
      activeHolds: [],
      now: new Date("2027-06-25T00:00:00Z"),
    });
    expect(slots.map((s) => s.time)).toEqual(["10:00", "11:00", "13:00"]);
  });

  it("offers Tuesday 13:00 OligoScan (ends exactly at 14:30 wrap)", () => {
    const slots = buildAvailableSlots({
      productSlug: "oligoscan",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [],
      existingBookings: [],
      activeHolds: [],
      now: new Date("2027-01-01T00:00:00Z"),
    });
    const thirteen = slots.find((s) => s.time === "13:00");
    expect(thirteen).toBeDefined();
    // 90 min after 13:00 = 14:30.
    expect(new Date(thirteen!.appointment_end_at).toISOString()).toBe(
      new Date("2027-01-05T14:30:00-07:00").toISOString(),
    );
  });

  it("drops a 90-min OligoScan when wrap-time would be exceeded", () => {
    // Make the wrap tighter (14:00) — 13:00 + 90 min = 14:30 which
    // now exceeds the wrap, so that slot should disappear.
    const tightWrap = seedWeekdaySettings().map((s) => ({
      ...s,
      hard_end_time: "14:00",
    }));
    const slots = buildAvailableSlots({
      productSlug: "oligoscan",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: tightWrap,
      overrides: [],
      existingBookings: [],
      activeHolds: [],
      now: new Date("2027-01-01T00:00:00Z"),
    });
    // 12:00 → 13:30 fits (< 14:00? no, 13:30 < 14:00 yes) — OK
    // 13:00 → 14:30 doesn't fit.
    expect(slots.map((s) => s.time)).toEqual(["12:00"]);
  });

  it("OligoScan at Tue 12:00 blocks the Tue 13:00 consult slot", () => {
    // Simulate an existing 90-min OligoScan booking at 12:00.
    const bookings: ExistingBooking[] = [
      {
        appointment_at: "2027-01-05T12:00:00-07:00",
        appointment_end_at: "2027-01-05T13:30:00-07:00",
        status: "complete",
      },
    ];
    const slots = buildAvailableSlots({
      productSlug: "consult",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [],
      existingBookings: bookings,
      activeHolds: [],
      now: new Date("2027-01-01T00:00:00Z"),
    });
    // 12:00 is taken outright. 13:00 would overlap 12:00-13:30 booking.
    expect(slots).toEqual([]);
  });

  it("cancelled bookings do not block slots", () => {
    const bookings: ExistingBooking[] = [
      {
        appointment_at: "2027-01-05T12:00:00-07:00",
        appointment_end_at: "2027-01-05T13:00:00-07:00",
        status: "cancelled",
      },
    ];
    const slots = buildAvailableSlots({
      productSlug: "consult",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [],
      existingBookings: bookings,
      activeHolds: [],
      now: new Date("2027-01-01T00:00:00Z"),
    });
    expect(slots.map((s) => s.time)).toEqual(["12:00", "13:00"]);
  });

  it("block override removes the whole day", () => {
    const override: ConsultAvailabilityOverride = {
      id: "o1",
      date: WINTER_TUE,
      kind: "block",
      start_time: null,
      end_time: null,
      reason: "Jenna out",
      allowed_products: null,
      active: true,
      created_at: "2027-01-01T00:00:00Z",
    };
    const slots = buildAvailableSlots({
      productSlug: "consult",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [override],
      existingBookings: [],
      activeHolds: [],
      now: new Date("2027-01-01T00:00:00Z"),
    });
    expect(slots).toEqual([]);
  });

  it("block override removes just an overlapping time range", () => {
    const override: ConsultAvailabilityOverride = {
      id: "o1",
      date: WINTER_TUE,
      kind: "block",
      start_time: "11:30",
      end_time: "12:30",
      reason: "School pickup conflict",
      allowed_products: null,
      active: true,
      created_at: "2027-01-01T00:00:00Z",
    };
    const slots = buildAvailableSlots({
      productSlug: "consult",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [override],
      existingBookings: [],
      activeHolds: [],
      now: new Date("2027-01-01T00:00:00Z"),
    });
    // 12:00 overlaps 11:30–12:30 — dropped. 13:00 is clear.
    expect(slots.map((s) => s.time)).toEqual(["13:00"]);
  });

  it("add override surfaces a non-rule slot on that date", () => {
    const override: ConsultAvailabilityOverride = {
      id: "o1",
      date: WINTER_TUE,
      kind: "add",
      start_time: "09:00",
      end_time: null,
      reason: "One-off morning",
      allowed_products: [...ALL_PRODUCTS] as unknown as ConsultAvailabilityOverride["allowed_products"],
      active: true,
      created_at: "2027-01-01T00:00:00Z",
    };
    const slots = buildAvailableSlots({
      productSlug: "consult",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [override],
      existingBookings: [],
      activeHolds: [],
      now: new Date("2027-01-01T00:00:00Z"),
    });
    expect(slots.map((s) => s.time)).toContain("09:00");
  });

  it("unexpired hold blocks the same slot; expired hold does not", () => {
    const now = new Date("2027-01-05T07:00:00-07:00");
    const active: ConsultSlotHold = {
      id: "h1",
      appointment_at: "2027-01-05T12:00:00-07:00",
      appointment_end_at: "2027-01-05T13:00:00-07:00",
      product_slug: "consult",
      stripe_session_id: null,
      client_email: null,
      expires_at: "2027-01-05T07:30:00-07:00",
      consumed_at: null,
      created_at: "2027-01-05T06:55:00-07:00",
    };
    const expired: ConsultSlotHold = { ...active, id: "h2", expires_at: "2027-01-05T06:55:00-07:00" };

    // Override lead-time to 0 so this test isolates hold behavior
    // rather than tripping on the 24h default the product uses.
    const slotsWithActive = buildAvailableSlots({
      productSlug: "consult",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [],
      existingBookings: [],
      activeHolds: [active],
      now,
      leadTimeMinutes: 0,
    });
    expect(slotsWithActive.map((s) => s.time)).toEqual(["13:00"]);

    const slotsWithExpired = buildAvailableSlots({
      productSlug: "consult",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [],
      existingBookings: [],
      activeHolds: [expired],
      now,
      leadTimeMinutes: 0,
    });
    expect(slotsWithExpired.map((s) => s.time)).toEqual(["12:00", "13:00"]);
  });

  it("enforces lead time — slots within lead window are filtered", () => {
    // "Now" is Tuesday 11:00 local, well past lead time to the 12:00 slot
    // if leadTimeMinutes = 120. So only 13:00 should remain.
    const now = new Date("2027-01-05T11:00:00-07:00");
    const slots = buildAvailableSlots({
      productSlug: "consult",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: seedWeekdaySettings(),
      overrides: [],
      existingBookings: [],
      activeHolds: [],
      now,
      leadTimeMinutes: 120,
    });
    expect(slots.map((s) => s.time)).toEqual(["13:00"]);
  });

  it("inactive weekday setting removes every rule-based slot that day", () => {
    const settings = seedWeekdaySettings().map((s) =>
      s.weekday === 2 ? { ...s, active: false } : s,
    );
    const slots = buildAvailableSlots({
      productSlug: "consult",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules: seedRules(),
      weekdaySettings: settings,
      overrides: [],
      existingBookings: [],
      activeHolds: [],
      now: new Date("2027-01-01T00:00:00Z"),
    });
    expect(slots).toEqual([]);
  });

  it("product not in allowed_products is filtered", () => {
    const rules = seedRules().map((r) =>
      r.start_time === "12:00"
        ? { ...r, allowed_products: ["consult"] as ConsultAvailabilityRule["allowed_products"] }
        : r,
    );
    const slots = buildAvailableSlots({
      productSlug: "oligoscan",
      fromDate: WINTER_TUE,
      toDate: WINTER_TUE,
      rules,
      weekdaySettings: seedWeekdaySettings(),
      overrides: [],
      existingBookings: [],
      activeHolds: [],
      now: new Date("2027-01-01T00:00:00Z"),
    });
    // 12:00 stripped (consult-only rule); 13:00 still offers OligoScan.
    expect(slots.map((s) => s.time)).toEqual(["13:00"]);
  });
});
