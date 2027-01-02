import type { ConsultProductSlug } from "@/lib/consults/products";

export interface ConsultAvailabilityRule {
  id: string;
  /** 0 = Sunday ... 6 = Saturday (matches JS Date.getDay()). */
  weekday: number;
  /** "HH:MM" or "HH:MM:SS" as returned by Supabase for time columns. */
  start_time: string;
  allowed_products: ConsultProductSlug[];
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ConsultWeekdaySetting {
  weekday: number;
  /** "HH:MM" wrap time; NULL = no wrap constraint. */
  hard_end_time: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ConsultAvailabilityOverride {
  id: string;
  /** ISO date, no time. */
  date: string;
  kind: "block" | "add";
  start_time: string | null;
  end_time: string | null;
  reason: string | null;
  allowed_products: ConsultProductSlug[] | null;
  active: boolean;
  created_at: string;
}

export interface ConsultSlotHold {
  id: string;
  appointment_at: string;
  appointment_end_at: string;
  product_slug: ConsultProductSlug;
  stripe_session_id: string | null;
  client_email: string | null;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

/**
 * One offerable slot as returned by GET /api/consults/availability.
 * Each entry is already filtered by product duration + wrap time +
 * existing bookings/holds, so the client can render it directly.
 */
export interface AvailableSlot {
  /** ISO date in Calgary local (YYYY-MM-DD). */
  date: string;
  /** "HH:MM" in Calgary local. */
  time: string;
  /** Full timestamp in ISO 8601 with timezone. */
  appointment_at: string;
  appointment_end_at: string;
  product_slug: ConsultProductSlug;
}
